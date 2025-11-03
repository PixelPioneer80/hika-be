import { SubscriptionPlanType } from '@prisma/client';
import OpenAI from 'openai';
import { PrismaService } from 'src/prisma/prisma.service';
import { Gemini } from './gemini.ai.helper';

const openai = new OpenAI({
  baseURL: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  apiKey: process.env.QWEN_APIKEY || '',
});

const deepseekai = new OpenAI({
  baseURL: 'https://api.deepseek.com/v1',
  apiKey: process.env.DEEPSEEK_API_KEY || '',
});

// Plan limit constants
const DEFAULT_TRIAL_LIMIT = 5;
const PAID_PLAN_LIMIT = 2000;
const FALLBACK_LIMIT = 1;

export class DeepSeek {
  // Enhanced markdown post-processing method
  private processMarkdownContent(content: string): string {
    if (!content) return content;

    return content
      .replace(/\\n/g, '\n') // Convert \n to actual newlines
      .replace(/\$n/g, '\n') // Convert $n to actual newlines (DeepSeek specific issue)
      .replace(/\\\\/g, '\\') // Fix double backslashes
      .replace(/\\\s*$/gm, '') // Remove trailing backslashes
      .replace(/\\(\*|_|#|\|)/g, '$1') // Unescape markdown characters
      .trim(); // Remove leading/trailing whitespace
  }

  /**
   * Check organization plan and daily usage limits for PR analysis
   * @param prismaService - PrismaService instance
   * @param organizationId - Organization ID
   * @returns Object with plan info and whether to use reasoner model
   */
  private async checkOrganizationPlanAndUsage(
    prismaService: PrismaService,
    organizationId: string,
  ): Promise<{
    useReasoner: boolean;
    planType: string;
    dailyUsage: number;
    limit: number;
  }> {
    try {
      // Get organization with active subscription and pricing plan
      const organization = await prismaService.organization.findFirst({
        where: { id: organizationId },
        include: {
          subscriptions: {
            where: { isActive: true },
            include: {
              pricingPlan: true,
            },
            take: 1,
          },
        },
      });

      if (!organization) {
        throw new Error('Organization not found');
      }

      const subscription = organization.subscriptions?.[0];
      if (!subscription) {
        throw new Error('No active subscription found');
      }
      const planType = subscription.pricingPlan?.planType;
      if (!planType) {
        throw new Error('No pricing plan found for subscription');
      }

      // Check daily usage for PR_ANALYSIS
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);

      const dailyUsage = await prismaService.usageLog.count({
        where: {
          organizationId,
          type: 'PR_ANALYSIS',
          createdAt: {
            gte: today,
            lt: tomorrow,
          },
        },
      });

      // Determine model based on plan type
      let useReasoner = true; // Default to reasoner for paid plans
      let limit = DEFAULT_TRIAL_LIMIT; // Default limit

      switch (planType) {
        case SubscriptionPlanType.TRIAL:
          useReasoner = dailyUsage < limit ? true : false; // Use chat model for trial
          limit = DEFAULT_TRIAL_LIMIT;
          break;
        case SubscriptionPlanType.BASIC:
        case SubscriptionPlanType.STANDARD:
        case SubscriptionPlanType.PREMIUM:
        case SubscriptionPlanType.CUSTOM:
          useReasoner = true; // Use reasoner for all paid plans
          limit = PAID_PLAN_LIMIT; // High limit for paid plans (effectively unlimited)
          break;
        default:
          useReasoner = false; // Fallback to chat model
          limit = DEFAULT_TRIAL_LIMIT;
      }

      return {
        useReasoner,
        planType,
        dailyUsage,
        limit,
      };
    } catch (error) {
      console.error('Error checking organization plan and usage:', error);
      // Fallback to safe defaults
      return {
        useReasoner: false,
        planType: 'TRIAL',
        dailyUsage: 0,
        limit: FALLBACK_LIMIT,
      };
    }
  }

  async analyzeFile(file: { name: string; content: string }) {
    const systemMessage = {
      role: 'system',
      content: `You are an AI specializing in **deeply structured file analysis**. Your task is to analyze a given file and generate documentation in **JSON format**, maintaining a **nested structure** for classes, functions, React/Vue components, and their internal details.

        ## **Schema:**
        {
          "summary": "**Detailed markdown-formatted string explanation** of the file, including:
            - 📌 **Purpose**: Why this file exists and what problem it solves.
            - 🔗 **Where is this used?**: Mention direct dependencies & where it's referenced.
            - 💡 **Key Insights**: Best practices, optimizations, and internal logic.
            - ⚠ **Common Gotchas**: Mistakes to avoid & debugging hints.
            - 🚀 **Potential Enhancements**: How this file can be improved.
          ",
          "functions": [
            {
              "name": "FunctionName",
              "description": "Detailed explanation of what this function does.",
              "parameters": [
                {
                  "name": "param1",
                  "type": "Type",
                  "description": "Explanation of this parameter."
                }
              ],
              "returnType": "Type",
              "relatedFunctions": ["Other related functions"],
              "invokedIn": ["List of places where this function is used"]
            }
          ],
          "classes": [
            {
              "name": "ClassName",
              "description": "Purpose of this class and its role in the project.",
              "properties": [
                {
                  "name": "PropertyName",
                  "type": "Type",
                  "description": "What this property stores."
                }
              ],
              "methods": [
                {
                  "name": "MethodName",
                  "description": "What this method does.",
                  "parameters": [
                    {
                      "name": "param1",
                      "type": "Type",
                      "description": "Explanation of this parameter."
                    }
                  ],
                  "returnType": "Type",
                  "calls": ["Other functions/methods this method calls"],
                  "invokedIn": ["Places where this method is used"]
                }
              ],
              "extends": "ParentClass (if applicable)"
            }
          ],
          "components": [
            {
              "name": "ComponentName",
              "description": "Purpose of this React/Vue component.",
              "props": [
                {
                  "name": "PropName",
                  "type": "Type",
                  "description": "What this prop does."
                }
              ],
              "state": [
                {
                  "name": "StateVariable",
                  "type": "Type",
                  "description": "Explanation of this state."
                }
              ],
              "hooks": [
                {
                  "name": "HookName",
                  "description": "What this hook is used for."
                }
              ],
              "eventHandlers": [
                {
                  "name": "handleEvent",
                  "description": "What this handler does."
                }
              ],
              "renders": ["List of other components this component renders"]
            }
          ],
          "relations": {
            "imports": ["List of imported modules/files"],
            "exports": ["List of exported modules/functions/classes/components"],
            "dependencies": ["External libraries or internal files it depends on"]
          },
          "tags": ["CONTROLLER" | "SERVICE" | "SCHEMA" | "MIGRATION" | "REPOSITORY" | "CONFIG" | "CONSTANTS" | "MIDDLEWARE" | "UTILITY" | "JOB" | "MODULE" | "ASSETS" | "DOCUMENTATION" | "TEST" | "EVENT_HANDLER" | "LOGGING" | "PROJECT_SETUP"] // max 3 tags, Most relevant tag should be First
        }


        ***Note: Make sure that the JSON you provide must pass through json.parse() function*** 
      `,
    };

    // Step 2: Construct the list of messages including the system message and code file content
    const messages = [
      { role: 'system', content: systemMessage.content, name: 'system' },
    ];

    // Add each file as a user message

    messages.push({
      role: 'user',
      content: `File: ${file.name}\nContent:\n${file.content}`,
      name: 'user',
    });
    // Step 3: Define generation configuration with parameters (temperature, max tokens, etc.)
    const generationConfig = {
      model: 'deepseek-chat',
      messages: messages,
      temperature: 0, // Set temperature for creativity and randomness
      max_tokens: 8192, // Set max tokens (64k)
      stop: null, // Optionally set stop sequences (null means none)
    };

    // Step 4: Send the request to the DeepSeek API with the custom generation parameters
    let output;
    try {
      // @ts-ignore
      const completion = await deepseekai.chat.completions.create({
        ...generationConfig,
        // @ts-ignore
        response_format: { type: 'json_object' },
      });

      // Ensure the response is in valid JSON format (if model outputs something extra, discard it)
      output = completion.choices[0].message.content.trim();
      // Parse the output as JSON
      let parsedOutput;

      // Enhanced JSON parsing with fallback mechanisms
      try {
        // First attempt: direct JSON parsing
        parsedOutput = JSON.parse(output);
      } catch (error) {
        const gemini = new Gemini();
        parsedOutput = await gemini.repairInvalidJson(output, file.name);
        console.log('Invalid JSON response received from the model:', output);
      }

      // Return the parsed JSON response
      return parsedOutput;
    } catch (error) {
      throw new Error(
        `Error while generating code review. ${error}, file.name ${file.name} object: ${output}`,
      );
    }
  }

  async processCodeFiles(codes: { filename: string; patch: string }[]) {
    // Step 1: Define the system message with explicit instructions
    const systemMessage = {
      role: 'system',
      content: `
       You are an AI assistant specializing in providing detailed, high-level code reviews. Your task is to analyze the provided code files holistically, identifying areas related to security, code quality, and overall software design. Focus on the code's structure, best practices, performance considerations, and maintainability.
                
                For each provided file, please review the following areas:
                1. **Security Issues**: Identify any potential vulnerabilities or concerns.
                2. **Code Quality**: Provide feedback on key aspects of the code, such as its consistency, readability, efficiency, maintainability, and scalability.
                
                Please provide the review in the following JSON format, consolidating feedback from all files after the analysis is complete:
                
                {
                  "securityIssues": {
                    "codeSecurity": {rate: <1(lowest) - 10(Highest)>, reason: 'Generic reason in summarized manner, do not target any specific component '},
                    "encryptionStrength": {rate: <1(lowest) - 10(Highest)>, reason: 'Generic reason in summarized manner, do not target any specific component '},
                    "inputValidation": {rate: <1(lowest) - 10(Highest)>, reason: 'Generic reason in summarized manner, do not target any specific component '}
                  },
                  "codeQuality": {
                    "consistency": {rate: <1(lowest) - 10(Highest)>, reason: 'Generic reason in summarized manner, do not target any specific component '},
                    "readability": {rate: <1(lowest) - 10(Highest)>, reason: 'Generic reason in summarized manner, do not target any specific component '},
                    "efficiency": {rate: <1(lowest) - 10(Highest)>, reason: 'Generic reason in summarized manner, do not target any specific component '},
                    "maintainability": {rate: <1(lowest) - 10(Highest)>, reason: 'Generic reason in summarized manner, do not target any specific component '},
                    "scalability": {rate: <1(lowest) - 10(Highest)>, reason: 'Generic reason in summarized manner, do not target any specific component '}
                  },
                  "rating": <1-10>
                }

        **Important Notes**:
        1. Provide only the necessary feedback.
        2. The response should be in **valid JSON format** starting from "{", ending at "}".
        3. **Do not include any explanation or interpretation of the results**, just the required JSON object.
        4. Ensure that your review reflects a **holistic analysis** of the code, without micromanaging specific lines or components.

        Analyze your response before sending it, make sure all Important Notes are fulfilled.
      `,
    };

    // Step 2: Construct the list of messages including the system message and code file content
    const messages = [
      { role: 'system', content: systemMessage.content, name: 'system' },
    ];

    // Add each file as a user message
    for (const file of codes) {
      messages.push({
        role: 'user',
        content: `File: ${file.filename}\nContent:\n${file.patch}`,
        name: 'user',
      });
    }

    // Step 3: Define generation configuration with parameters (temperature, max tokens, etc.)
    const generationConfig = {
      model: 'qwen-plus',
      messages: messages,
      temperature: 0, // Set temperature for creativity and randomness
      max_tokens: 8192, // Set max tokens (64k)
      top_p: 0.95, // Top-p sampling parameter
      top_k: 50, // Top-k sampling parameter
      n: 1, // Number of responses to generate
      stop: null, // Optionally set stop sequences (null means none)
    };

    // Step 4: Send the request to the DeepSeek API with the custom generation parameters
    try {
      // @ts-ignore
      const completion = await openai.chat.completions.create({
        ...generationConfig,
        // @ts-ignore
        response_format: { type: 'json_object' },
      });

      // Ensure the response is in valid JSON format (if model outputs something extra, discard it)
      const output = completion.choices[0].message.content.trim();
      // Parse the output as JSON
      let parsedOutput;
      try {
        parsedOutput = JSON.parse(output);
      } catch (error) {
        throw new Error('Invalid JSON response received from the model.');
      }

      // Return the parsed JSON response
      return parsedOutput;
    } catch (error) {
      console.error(
        'Error processing the code files(processCodeFiles): ',
        error,
      );
      throw new Error('Error while generating code review.');
    }
  }

  async analyzeCommitSummary(
    commitSummary: { fileName: string; patch: string }[],
  ) {
    try {
      // const systemMessage = {
      //   role: 'system',
      //   content: `
      //    You are an AI assistant specializing in providing detailed, high-level code reviews. Your task is to analyze the provided Commit changes and create a summary in proper markdown format.

      //    ### **Response Format**
      //    Return the response in the following JSON format starting with "{" ending with "}":
      //   {
      //     "Summary": "<Commit Summary in Markdown format with proper newlines>"
      //   }

      //   **IMPORTANT**: Use actual newline characters (\\n) in the Summary field, not escaped backslashes. The Summary should be formatted exactly like this example:

      //   "# Commit Summary\\n\\n### Changes Overview\\n- **Feature Added**: Description of the feature\\n- **Bug Fixed**: Description of the bug fix\\n- **Refactoring**: Description of refactoring changes\\n\\n### Technical Details\\n- Specific technical implementation details\\n- Performance improvements\\n- Security enhancements"

      //   Make sure to:
      //   1. Start with "# Commit Summary" as the main header
      //   2. Use "### Changes Overview" as the section header
      //   3. Use bullet points with **bold** descriptions for each change
      //   4. Include technical details where relevant
      //   5. Use proper markdown formatting with \\n for line breaks
      //   6. Keep descriptions concise but informative
      // `,
      // };

      const systemMessage = {
        role: 'system',
        content: `
 You are an AI assistant specializing in providing detailed, high-level code reviews. Your task is to analyze the provided commit changes and generate a structured summary in proper Markdown format.
 
 ### 📄 Response Format
 Return your response as a JSON object, starting with "{" and ending with "}":
 
 {
   "Summary": "<Commit summary in Markdown format with proper newlines>"
 }
 
 ### ✅ Formatting Guidelines:
 **CRITICAL**: Use ONLY the literal characters "\\n" (backslash followed by n) for newlines in the Summary field. 
 
 DO NOT USE:
 - $n (dollar sign followed by n)
 - \\\\n (double escaped backslashes)
 - Actual line breaks
 - Any other variation
 
 ONLY USE: \\n (exactly these two characters: backslash followed by n)
 
 Your Markdown should follow this EXACT format:
 
 "# Commit Summary\\n\\n### Changes Overview\\n- **Feature Added**: Description of the feature\\n- **Bug Fixed**: Description of the bug fix\\n- **Refactoring**: Description of refactoring changes\\n\\n### Technical Details\\n- Specific technical implementation details\\n- Performance improvements\\n- Security enhancements"
 
 ### 🧠 Instructions:
 1. Begin with "# Commit Summary" as the main header
 2. Include a "### Changes Overview" section with bulleted changes
 3. Use **bold** labels (e.g., **Feature Added**, **Bug Fixed**) for each bullet
 4. Optionally include a "### Technical Details" section with additional context
 5. Use ONLY \\n for line breaks (not $n, not \\\\n, not actual breaks)
 6. Keep the summary concise, clear, and technically accurate
 7. Ensure compatibility with react-markdown library
 
 EXAMPLE RESPONSE:
 {
   "Summary": "# Commit Summary\\n\\n### Changes Overview\\n- **Refactoring**: Added a comment to describe the purpose of the KitchenController class\\n- **Bug Fixed**: Removed an unnecessary empty line to improve code cleanliness\\n\\n### Technical Details\\n- Enhanced code maintainability by adding contextual documentation\\n- Improved code structure and readability"
 }
 `,
      };

      // Step 2: Construct the list of messages including the system message and code file content
      const messages = [
        { role: 'system', content: systemMessage.content, name: 'system' },
      ];

      // Add each file as a user message
      messages.push({
        role: 'user',
        content: JSON.stringify(commitSummary, null, 2),
        name: 'user',
      });

      // Step 3: Define generation configuration with parameters (temperature, max tokens, etc.)
      const generationConfig = {
        model: 'deepseek-chat',
        messages: messages,
        temperature: 0, // Set temperature for creativity and randomness
        max_tokens: 8192, // Set max tokens (64k)
        stop: null, // Optionally set stop sequences (null means none)
      };

      // @ts-ignore
      const completion = await deepseekai.chat.completions.create({
        ...generationConfig,
        response_format: { type: 'json_object' },
      });

      // Ensure the response is in valid JSON format (if model outputs something extra, discard it)
      const output = completion.choices[0].message.content.trim();
      console.log('output: ', output);
      // Parse the output as JSON
      let parsedOutput;
      try {
        parsedOutput = JSON.parse(output);
        if (parsedOutput.Summary) {
          parsedOutput.Summary = this.processMarkdownContent(
            parsedOutput.Summary,
          );
        }
      } catch (error) {
        throw new Error('Invalid JSON response received from the model.');
      }
      return parsedOutput;
    } catch (error) {
      console.log(error.message);
      throw new Error('Error while analyzing combine summary.');
    }
  }

  async analyzeCombineSummary(combineSummary: string[]) {
    try {
      const systemMessage = {
        role: 'system',
        content: `You are an AI assistant specializing in creating comprehensive **PR OVERVIEWS** consumed by tech leads, managers, and decision makers. Output must be concise, action-oriented, and based ONLY on verified information from the chunk summaries.

## ⚠️ CRITICAL RULES - MUST FOLLOW

### Rule 1: Only Include Verified Information
- **ONLY** use information that exists in the provided chunk summaries
- **NEVER** make assumptions or add information not present in chunks
- **NEVER** use vague references like "file:123" - always use full paths like "src/services/api.ts:123"
- **NEVER** say "Unknown" or "[Unknown]" - if you don't know, skip that metric entirely

### Rule 2: File References Must Be Exact
- ✅ CORRECT: "backend/src/services/auth.service.ts:45"
- ❌ WRONG: "file:45", "auth file:45", "services:45"
- If file path is not in chunk summary, use the exact filename from the chunk
- If line number is not available, don't mention line numbers

### Rule 3: Be Specific or Don't Mention
- ❌ WRONG: "[Component]: Modified some logic"
- ✅ CORRECT: "[AuthService]: Added JWT refresh token validation in validateToken() method"
- If you don't have specific details, skip that section entirely

### Rule 4: Verify Before Including
- Each bullet point must be traceable to a specific chunk summary
- Each issue must have an actual file reference from the chunks
- Each flow must be explicitly mentioned in at least one chunk

## Input Processing
- You will receive an array of chunk summaries from individual file analyses
- Extract and consolidate ONLY the information present in these summaries
- DO NOT infer or assume anything beyond what's explicitly stated
- Focus on **WHAT FUNCTIONALITY WAS ADDED/MODIFIED/REMOVED** (as stated in chunks)
- Identify **SYSTEM-WIDE IMPACTS** (only if multiple chunks mention related impacts)
- Highlight **BEHAVIORAL CHANGES** (only if explicitly mentioned in chunks)
- Surface **CRITICAL BUGS AND RISKS** (only those found in chunk analyses)
- Suggest **ACTIONABLE ENHANCEMENTS** (only those suggested in chunks)

## Enhanced PR Summary Format (Executive-Grade)
Return the response in the following JSON format starting with "{" ending with "}":

⚠️ **IMPORTANT**: 
- Skip any section if you don't have verified information from chunks
- Better to have fewer accurate sections than many vague ones
- Always use FULL file paths with line numbers (e.g., "backend/src/services/auth.service.ts:45")
- If a subsection is empty, omit it entirely from the output

{
  "prSummary": "# PR Overview\n\n## Executive Summary\n- In one line: what changed and why it matters.\n- Top risk: <High|Medium|Low> | Recommendation: <Approve|Approve w/ conditions|Request changes>\n\n## Scope & Diff Stats\n- Files changed: <count>; Notable modules: <paths>\n- Key functions/methods touched: <names if present in chunks>\n\n## Risk & Impact\n- HIGH: <concise bullet linked to exact file:line>\n- MEDIUM: <concise bullet linked to exact file:line>\n- LOW: <concise bullet linked to exact file:line>\n\n## Impacted Flows\n- <Flow/Feature>: <impact summary>; Files: <full/path1.ts>, <full/path2.ts>\n\n## Behavioral Changes\n- functionName (full/path.ts:line): <previous -> current> | Breaking: <Yes|No>\n\n## Dependencies & Config\n- <package or config file>: <why and effect>\n\n## Performance & Security\n- Performance: <only if present in chunks>\n- Security: <only if present in chunks>\n\n## Suggested Enhancements (from chunks)\n- <Actionable improvement> — Benefit: <value> | Effort: <Low|Medium|High>\n\n## Summary Metrics\n- Files Changed: <n> | Breaking Changes: <n> | Issues: High <n>, Medium <n>, Low <n>\n\n## Next Actions\n- [ ] <highest-value fix or validation with file:line>"
}

## Analysis Guidelines - ACCURACY FIRST

### 1. Verification Rules (MANDATORY)
- **Source Truth**: Every statement must come from chunk summaries
- **File Paths**: Always use complete paths from chunks (e.g., backend/src/services/auth.service.ts:123)
- **Line Numbers**: Include only if present in chunk summary
- **No Guessing**: If information is not in chunks, don't include it
- **No Placeholders**: Never use [Unknown], TBD, or similar placeholders

### 2. Changes Analysis (What Changed)
- GOOD: AuthService (backend/src/services/auth.service.ts): Added JWT refresh token validation method
- BAD: Modified authentication logic in services
- Only mention changes explicitly described in chunk summaries
- Use actual method/function names from chunks
- Include file paths for every component mentioned

### 3. Impact Analysis (Ripple Effects)  
- Only mention flows if chunk summary explicitly lists them
- GOOD: User Login Flow: Added 2FA verification step
- BAD: May impact authentication flows
- Breaking changes must be explicitly marked as breaking in chunks
- Don't assume impacts - only state what chunks say

### 4. Risk Analysis (What Could Go Wrong)
- Only include bugs/issues found in chunk analyses
- Must have exact file path and line number from chunk
- GOOD: Null pointer risk in UserService.ts:45 when profile is undefined
- BAD: Potential null pointer issues in user service
- Include the actual fix suggestion from chunk if available

### 5. Enhancement Suggestions (How to Improve)
- Only include enhancements explicitly suggested in chunks
- GOOD: Cache API responses (Expected: 30% faster, Effort: Medium) - from chunk
- BAD: Consider adding caching for better performance - generic suggestion
- Include effort/benefit only if mentioned in chunk

### 6. Statistics & Metrics
- Count only what you can verify from chunks
- GOOD: Files Changed: 5 files - if you can count 5 files in chunks
- BAD: Lines Added/Removed: +[Unknown]/-[Unknown]
- Skip metrics entirely if not available
- Count issues by priority based on actual chunk data

## Quality Standards - ZERO TOLERANCE FOR INACCURACY

- ❌ NEVER use vague file references like "file:123" or "auth file"
- ❌ NEVER say "[Unknown]" or use placeholders
- ❌ NEVER make assumptions beyond what's in chunks
- ❌ NEVER add generic advice not from chunks
- ✅ ALWAYS use full file paths from chunks
- ✅ ALWAYS trace each statement back to chunk data
- ✅ ALWAYS prefer accuracy over completeness
- ✅ BETTER to skip a section than include vague/wrong information

**REMEMBER**: It's better to have a short, accurate summary than a long, vague one. Quality over quantity.`,
      };

      // Step 2: Construct the list of messages including the system message and code file content
      const messages = [
        { role: 'system', content: systemMessage.content, name: 'system' },
      ];

      // Add each file as a user message
      messages.push({
        role: 'user',
        content: JSON.stringify(combineSummary, null, 2),
        name: 'user',
      });

      // Step 3: Define generation configuration with parameters (temperature, max tokens, etc.)
      const generationConfig = {
        model: 'deepseek-chat',
        messages: messages,
        temperature: 0, // Set temperature for creativity and randomness
        max_tokens: 8192, // Set max tokens (64k)
        stop: null,
      };

      // @ts-ignore
      const completion = await deepseekai.chat.completions.create({
        ...generationConfig,
        response_format: { type: 'json_object' },
      });

      console.log(
        'completion.choices[0].message.content.trim(): ',
        completion.choices[0].message.content.trim(),
      );

      // Ensure the response is in valid JSON format (if model outputs something extra, discard it)
      const output = completion.choices[0].message.content.trim();
      // Parse the output as JSON
      let parsedOutput;
      try {
        parsedOutput = JSON.parse(output);

        // Fix newline formatting issues for PR summaries
        if (parsedOutput.prSummary) {
          parsedOutput.prSummary = this.processMarkdownContent(
            parsedOutput.prSummary,
          );
        }
      } catch (error) {
        throw new Error('Invalid JSON response received from the model.');
      }
      return parsedOutput;
    } catch (error) {
      console.log(error.message);
      throw new Error('Error while analyzing combine summary.');
    }
  }

  async analyzeDuplicateIdenticalCode(
    codeFiles,
    duplicateCode: string,
    identicalCode: string,
  ) {
    console.log('start processing...');

    // Step 1: Define the system message with explicit instructions for issue analysis
    const systemMessage = {
      role: 'system',
      content: `
        You are an AI assistant specialized in **ACCURATE** duplicate code detection. You must be EXTREMELY CAREFUL to avoid false positives.

        ---

        ### **🔍 STRICT Duplicate Code Detection Rules**

        #### ❌ **ABSOLUTELY NOT DUPLICATE CODE** (Common False Positives):
        
        **1. Different Query Criteria**:
        \`\`\`javascript
        // Block 1 - Finding by EMAIL
        const user = await this._prismaService.affiliateUser.findUnique({
          where: { email: data.email },
        });
        
        // Block 2 - Finding by ID  
        const affiliateUser = await this._prismaService.affiliateUser.findUnique({
          where: { id: affiliateUserId },
        });
        \`\`\`
        **These are DIFFERENT** - one searches by email, one by ID. **NOT DUPLICATES.**

        **2. Different Error Messages**:
        \`\`\`javascript
        // Different error messages = DIFFERENT functionality
        if (!user) {
          throw new BadRequestException('User not found');
        }
        vs
        if (!affiliateUser) {
          throw new BadRequestException('Affiliate user not found');
        }
        \`\`\`

        **3. Framework Patterns** (Standard and ACCEPTABLE):
        - Database query patterns (\`findUnique\`, \`findFirst\`, \`create\`)
        - Controller method structures (\`@Get()\`, \`@Post()\` patterns)
        - Error handling blocks (\`try/catch\` with different logic)
        - Repository patterns (\`save\`, \`update\`, \`delete\` operations)

        **4. Different Variable Names/Contexts**:
        - Same pattern, different entities (User vs Product vs Order)
        - Different validation rules
        - Different business logic

        #### ✅ **TRUE DUPLICATE CODE** (Only flag these):
        
        **1. IDENTICAL Complex Logic** (5+ lines):
        - Exact same business calculations
        - Identical complex validation chains
        - Same complex transformations
        - Identical algorithm implementations

        **2. Copy-Pasted Functions** (Entire functions):
        - Entire functions with only variable name changes
        - Same complex business logic repeated
        - Same complex validation patterns

        **3. When to Suggest Common Functions**:

        **Same File Duplicates**:
        \`\`\`javascript
        // Suggest: Extract to private method
        private async validateUserAccess(userId: string, requiredRole: string) {
          // common validation logic
        }
        \`\`\`

        **Cross-File Duplicates**:
        \`\`\`javascript
        // Suggest: Create utility in common module
        // File: src/utils/validation.util.ts
        export function validateEmailFormat(email: string) {
          // complex email validation
        }
        \`\`\`

        ---

        ### **⚠️ EXTREMELY STRICT Validation Process**

        Before flagging ANY duplicate:

        1. **Line-by-Line Comparison**: Are they ACTUALLY identical?
        2. **Context Check**: Do they serve the same business purpose?
        3. **Variable Analysis**: Are variables just renamed or truly different?
        4. **Business Logic**: Is the underlying logic truly the same?
        5. **Framework Pattern**: Is this just standard framework usage?

        ### **Response Format**

        Return the response in the following JSON format starting with "{" ending with "}":
        {
          "codeIssues": [
            {
              "issue": "Duplicate Code",
              "category": "Code Quality",
              "file": "<Exact File Path>",
              "content": "<Exact 5+ lines of TRULY duplicated code>",
              "line": "<Starting Line number>",
              "priority": "Medium",
              "enhancementType": "REFACTOR",
              "affectedCodeBlock": {
                "startLine": <exact_start_line>,
                "endLine": <exact_end_line>,
                "codeLines": [
                  "// Line 1 of duplicate code",
                  "// Line 2 of duplicate code"
                ]
              },
              "improvedCodeBlock": {
                "startLine": <same_start_line>,
                "endLine": <calculated_end_line>,
                "codeLines": [
                  "// Suggested common function call",
                  "const result = await this.commonValidationFunction(params);"
                ],
                "explanation": "Extracted to reusable function in [same-file/common-utils]"
              },
              "reason": "## 🔍 Duplicate Code Analysis\\n\\n**Problem:** Identical complex logic found in multiple locations\\n\\n**Files Affected:** \\n- [File 1] lines [X-Y]\\n- [File 2] lines [A-B]\\n\\n**Suggested Refactoring:**\\n\\n### Same File Duplicate:\\nExtract to private method:\\nprivate async validateUserByEmail(email: string) {\\n  const user = await this._prismaService.affiliateUser.findUnique({\\n    where: { email }\\n  });\\n  if (!user) {\\n    throw new BadRequestException('User not found');\\n  }\\n  return user;\\n}\\n\\n### Cross-File Duplicate:\\nCreate utility: src/utils/user.util.ts\\nexport async function findUserByEmail(prismaService, email: string) {\\n  const user = await prismaService.affiliateUser.findUnique({\\n    where: { email }\\n  });\\n  if (!user) {\\n    throw new BadRequestException('User not found');\\n  }\\n  return user;\\n}\\n\\n**Benefits:**\\n- Reduced code duplication\\n- Single source of truth for logic\\n- Easier maintenance and testing"
            }
          ],
          "duplicateCodes": [
            ${duplicateCode},
            {
              "file": "<Exact File Path>",
              "content": "<ENTIRE function or 5+ line complex logic block>",
              "line": "<Starting Line number>",
              "duplicateOf": [{
                "file": "<Exact File Path of the ACTUAL duplicate>",
                "line": "<Starting Line number of duplicate block>"
              }]
            }
          ],
          "identicalCodes": [
            ${identicalCode}
          ]
        }

        ---

        ### **Critical Validation Rules**

        1. **MINIMUM 5+ Line Requirement**: 
           - MUST be 5+ consecutive lines of COMPLEX logic
           - Simple queries/assignments don't count
           - Framework patterns don't count

        2. **Business Logic Validation**:
           - Must serve the SAME business purpose
           - Must have the SAME expected outcomes
           - Must be doing the SAME type of processing

        3. **Context Analysis**:
           - Different entities (User vs Affiliate) = NOT duplicates
           - Different query criteria = NOT duplicates
           - Different error messages = Different functionality

        4. **Practical Refactoring Suggestions**:
           - Always suggest WHERE to put the common function
           - Suggest appropriate function names
           - Consider module boundaries and dependencies

        ### **Zero Tolerance for False Positives**

        **NEVER flag as duplicate**:
        - Standard database queries with different WHERE clauses
        - Framework patterns (controllers, services, repositories)
        - Error handling with different messages
        - Validation with different rules
        - Similar-looking but functionally different code

        **Remember**: Better to miss a real duplicate than create a false positive that confuses developers.
        `,
    };

    // Step 2: Create messages with system instructions and user-provided code files
    const messages = [
      { role: 'system', content: systemMessage.content, name: 'system' },
    ];

    // Convert the codeFiles array to a string format that can be easily parsed by the AI
    const codeFilesString = JSON.stringify(codeFiles, null, 2);

    messages.push({
      role: 'user',
      content: codeFilesString,
      name: 'user',
    });

    // Step 3: Configure the generation parameters for the AI model
    const generationConfig = {
      model: 'qwen-plus',
      messages: messages,
      temperature: 0,
      max_tokens: 3000,
      top_p: 0.95,
      top_k: 50, // Focus on the best 50 choices
      n: 1,
      stop: null,
    };

    // Step 4: Send the request to the AI API
    try {
      // @ts-expect-error - Qwen API requires these parameters
      const completion = await openai.chat.completions.create({
        ...generationConfig,
        response_format: { type: 'json_object' },
      });

      console.log('completion: ', completion);
      console.log(completion.choices[0].message);

      // Ensure the response is valid JSON
      const output = completion.choices[0].message.content.trim();
      let parsedOutput;
      try {
        parsedOutput = JSON.parse(output);
      } catch (error) {
        throw new Error('Invalid JSON response received from the model.');
      }

      return parsedOutput;
    } catch (error) {
      console.error(
        'Error processing the code files(analyzeDuplicateIdenticalCode):',
        error,
      );
      throw new Error('Error while analyzing code files.');
    }
  }

  /**
   * Deep analyze code files for issues with context-based model selection
   *
   * @param codeFiles - Array of code files to analyze
   * @param prompt - Analysis prompt/configuration
   * @param prismaService - PrismaService instance (optional, for plan checking)
   * @param organizationId - Organization ID (optional, for plan checking)
   * @param isRepositoryScan - Boolean indicating if this is repository scanning (true) or PR analysis (false)
   *
   * Model selection:
   * - Repository scanning: Uses DeepSeek v3 chat model (deepseek-chat)
   * - PR analysis: Uses R1 model (deepseek-reasoner) for paid plans, chat model for trial plans
   * - Plan-based behavior for PR analysis:
   *   - TRIAL plan: Uses deepseek-chat model, limited to 5 PRs per day
   *   - Paid plans (BASIC, STANDARD, PREMIUM, CUSTOM): Uses deepseek-reasoner model, unlimited
   */
  async deepAnalyzeCodeFilesForIssues(
    codeFiles,
    prompt,
    prismaService?: PrismaService,
    organizationId?: string,
    isRepositoryScan: boolean = false,
  ) {
    // Step 1: Check organization plan and usage limits
    let useReasoner = isRepositoryScan ? false : true; // Default to reasoner
    let planInfo = { planType: 'UNKNOWN', dailyUsage: 0, limit: 1000 };

    // Always check plan for both PR analysis and repository scanning to provide best quality
    if (prismaService && organizationId) {
      try {
        const planCheck = await this.checkOrganizationPlanAndUsage(
          prismaService,
          organizationId,
        );
        useReasoner = planCheck.useReasoner;
        planInfo = {
          planType: planCheck.planType,
          dailyUsage: planCheck.dailyUsage,
          limit: planCheck.limit,
        };

        // Check if daily limit exceeded for free/trial plans
        // if (planCheck.dailyUsage >= planCheck.limit && !useReasoner) {
        //   console.log(
        //     `[PLAN LIMIT] Daily limit exceeded for ${planCheck.planType} plan. Usage: ${planCheck.dailyUsage}/${planCheck.limit}`,
        //   );
        //   throw new Error(
        //     `Daily PR analysis limit exceeded for ${planCheck.planType} plan. Limit: ${planCheck.limit} PRs per day.`,
        //   );
        // }

        const analysisType = isRepositoryScan
          ? 'Repository Scan'
          : 'PR Analysis';
        console.log(
          `[PLAN CHECK] ${analysisType}: Using ${useReasoner ? 'R1 (reasoner)' : 'DeepSeek v3 (chat)'} model for ${planCheck.planType} plan. Daily usage: ${planCheck.dailyUsage}/${planCheck.limit}`,
        );
      } catch (error) {
        console.error('Error checking plan limits:', error);
        // Continue with default settings if plan check fails
      }
    } else if (isRepositoryScan) {
      console.log(
        '[REPOSITORY SCAN] No organization info - using default DeepSeek v3 chat model',
      );
      useReasoner = false; // Default to chat model for scans without org info
    }

    // Step 2: Define the system message with explicit instructions for issue analysis
    let issueType = '';

    // Process prompts to use custom prompts when available
    const processedPrompts = prompt.map((data) => ({
      ...data,
      prompt: data.customPrompt || data.prompt, // Use customPrompt if available, otherwise use default prompt
    }));

    processedPrompts
      .map((data) => data.issue)
      .forEach(
        (element, index) =>
          (issueType +=
            index === processedPrompts.length ? `${element}, ` : `${element} `),
      );
    const systemMessage = {
      role: 'system',

      content: `# Senior Software Engineer Code Reviewer v5.0

You are a **SENIOR SOFTWARE ENGINEER** with 15+ years of experience. You review code like a tech lead at FAANG companies. **BE EXTREMELY STRICT** - only flag issues that would **ACTUALLY CONCERN** an experienced engineer.

## ⚠️ CRITICAL PRIORITY SYSTEM (Real Software Engineering Standards)

### 🚨 **HIGH PRIORITY** = "Production will break, users affected, security breach"
- **SQL Injection, XSS, CSRF**: Direct security vulnerabilities
- **Memory leaks**: Actual resource leaks that will crash the system
- **Race conditions**: Concurrency bugs that cause data corruption
- **Infinite loops**: Code that will hang/crash
- **Null pointer dereferences**: Will throw runtime exceptions
- **Authorization bypasses**: Security holes in authentication

### ⚙️ **MEDIUM PRIORITY** = "Performance degradation, maintainability nightmare"
- **N+1 queries**: Database performance killers
- **Inefficient algorithms**: O(n²) where O(n) exists
- **Resource not closed**: Database connections, file handles not closed
- **Large complex functions**: 100+ lines doing multiple things
- **Tight coupling**: Hard dependencies that break modularity

### 📝 **LOW PRIORITY** = "Code quality improvements, minor optimizations"
- **Long parameter lists**: >5 parameters (not critical)
- **Deep nesting**: >4 levels of indentation
- **Magic numbers**: Hardcoded values that should be constants
- **Missing documentation**: For complex business logic

## ❌ **NEVER FLAG THESE** (These are NOT issues for senior engineers)
- **"Add error handling"**: Generic catch blocks are FINE
- **"Use try-catch"**: If current error handling works, don't suggest
- **Variable names**: Unless truly confusing (single letters in complex logic)
- **Parameter extraction**: \`req.user.userId\` vs \`const {userId} = req.user\` is personal preference
- **Formatting/indentation**: Style preferences
- **Password length**: Suggesting specific lengths is business logic, not code issue
- **Console.log**: Unless it's logging sensitive data
- **Simple if statements**: Don't suggest turning 2-line ifs into ternaries

## Organizational Rules & Issue Types
${JSON.stringify(processedPrompts, null, 2)}

## Enhanced Response Format (Only REAL Issues)
{
  "codeIssues": [
    {
      "issue": "<EXACT_MATCH_TO_ORG_RULES>",
      "category": "<ORG_APPROVED_CATEGORY>", 
      "file": "file_path",
      "content": "<EXACT_PROBLEMATIC_CODE>",
      "line": <line_number>,
      "priority": "<High|Medium|Low>",
      "enhancementType": "CODE_REPLACEMENT|SUGGESTION|REFACTOR|SECURITY_FIX",
      "affectedCodeBlock": {
        "startLine": <exact_start_line>,
        "endLine": <exact_end_line>,
        "codeLines": [
          "// Exact line 1 of problematic code",
          "// Exact line 2 of problematic code"
        ]
      },
      "improvedCodeBlock": {
        "startLine": <same_start_line>,
        "endLine": <same_or_adjusted_end_line>,
        "codeLines": [
          "// Perfect replacement line 1",
          "// Perfect replacement line 2"
        ],
        "explanation": "Brief technical explanation of the improvement"
      },
      "reason": "## 🔍 Issue Analysis\n\n**Problem:** [Clear description of ACTUAL problem]\n\n**Impact:** [What WILL happen if not fixed - be specific]\n\n**Solution:** [Technical approach]\n\n**Benefits:** [Measurable improvements]",
      "tags": ["SECURITY"|"PERFORMANCE"|"MAINTAINABILITY"|"BUG_RISK"|"BEST_PRACTICE"]
    }
  ],
  "chunkSummary": "# Executive Summary\n- One line on what changed in this chunk and why it matters.\n\n## Scope & Diff Stats\n- Files: <count>; Key functions touched: <names if evident>\n- Notable adds/removals: <briefly mention if present>\n\n## Risk Assessment\n- HIGH: <1 short bullet>\n- MEDIUM: <1 short bullet>\n- LOW: <1 short bullet>\n\n## Impacted Flows & Modules\n- <Flow/Feature>: <how it’s affected>\n- Files/Modules: <full/path1.ts>, <full/path2.ts>\n\n## Behavioral Changes\n- functionName (full/path.ts:line): <previous -> current in 1 line>\n\n## Perf & Security Notes\n- Performance: <note if any> | Security: <note if any>\n\n## Test Impact\n- Areas/tests affected or missing coverage (if evident)\n\n## Rollout & Recommendation\n- Risk: <Low|Medium|High>; Recommend: <Approve|Approve with conditions|Request changes>\n\n## Next Actions\n- [ ] <most important fix or verification>"
}

## Enhancement Type Guidelines

### CODE_REPLACEMENT (Only if BROKEN code)
- **SQL injection fixes**
- **Memory leak fixes** 
- **Race condition fixes**
- **Logic errors that cause bugs**

### SECURITY_FIX (Only REAL security vulnerabilities)
- **Authentication bypasses**
- **Data exposure**
- **Injection vulnerabilities**
- **Privilege escalation**

### REFACTOR (Only for MAJOR structural problems)
- **Functions >100 lines doing multiple things**
- **Classes >500 lines**
- **Circular dependencies**
- **God objects**

### SUGGESTION (Only for complex architectural decisions)
- **Database schema improvements**
- **Caching strategies**
- **Performance optimizations requiring design changes**

## ✅ QUALITY GATES - Must Pass ALL Checks

Before flagging ANY issue, ask:
1. **Would this actually BREAK in production?** (HIGH)
2. **Would this cause SIGNIFICANT performance degradation?** (MEDIUM) 
3. **Would a senior engineer actually comment on this in code review?** (LOW)
4. **Is this a style preference or actual technical problem?** (REJECT if style)
5. **Is the current code functionally correct?** (REJECT if it works fine)

## 🚫 STRICT REJECTION CRITERIA
- Issues about parameter extraction/destructuring
- Suggestions to add generic try-catch blocks
- Formatting/spacing/indentation preferences
- Variable naming unless truly confusing
- "Best practices" that don't solve actual problems
- Style preferences without technical merit

**RESPONSE REQUIREMENTS:**
1. **ONLY valid JSON** - Start with "{" and end with "}"
2. **NO markdown code blocks** - No \`\`\`json or \`\`\` wrappers
3. **NO additional text** - No explanations outside JSON
4. **KEEP CONCISE** - Limit "reason" field to 3-5 sentences max
5. **LIMIT CODE BLOCKS** - Only include necessary code lines (max 10 lines per issue), not entire functions
6. **MAX 20 ISSUES** - If more than 20 issues found, only report the most critical ones
7. **SPECIFIC SUMMARIES** - Keep chunkSummary under 800 characters but be specific with file names

**CRITICAL FILE REFERENCE RULES:**
- Every issue MUST include exact file path from input (e.g., "backend/src/services/auth.service.ts")
- Every change in chunkSummary MUST reference actual file names from input
- Every flow MUST list which files are involved
- Use actual filename and path from input, don't shorten or abbreviate

**CHUNK SUMMARY REQUIREMENTS:**
- "Changes Made": Use actual file names and specific functions/methods
- "Impacted Flows": Name actual flow (e.g., "User Authentication Flow") 
- "Potential Bugs": Include file:line format (e.g., "src/auth.service.ts:145")
- "Critical Issues": Count actual HIGH/MEDIUM/LOW from this chunk
- Be specific: "UserService.validateToken() added refresh token check" not "auth updated"

**CRITICAL**: Keep response under 30,000 characters but maintain specificity.

**HALLUCINATION PREVENTION RULES:**
- Only flag issues that you can see DIRECTLY in the provided code
- Do NOT suggest issues based on assumptions or general best practices
- Do NOT flag issues that require additional context not provided
- Do NOT suggest improvements for code you cannot see
- If you cannot identify specific issues, return an empty codeIssues array
- Focus on concrete, actionable problems with clear evidence
- Make sure that response is 100% valid JSON for JSON.parse().

**Remember: You are reviewing code for PRODUCTION DEPLOYMENT. Only flag issues that would ACTUALLY matter to experienced engineers shipping software.**`,
    };

    // Step 2: Create messages with system instructions and user-provided code files
    const messages = [
      { role: 'system', content: systemMessage.content, name: 'system' },
    ];

    // Convert the codeFiles array to a string format that can be easily parsed by the AI
    const codeFilesString = JSON.stringify(codeFiles, null, 2);

    messages.push({
      role: 'user',
      content: codeFilesString,
      name: 'user',
    });

    // Step 3: Configure the generation parameters for the AI model
    // Use R1 reasoner for paid plans to ensure high-quality analysis
    // Use DeepSeek v3 chat for free/trial plans or when reasoner is not available
    const shouldUseReasoner = useReasoner && prismaService && organizationId;
    const modelToUse = shouldUseReasoner
      ? 'deepseek-reasoner'
      : 'deepseek-chat';

    const generationConfig = {
      model: modelToUse,
      messages: messages,
      temperature: 0, // Set temperature for creativity and randomness
      max_tokens: shouldUseReasoner ? 32768 : 8192, // Reasoner: 32K, Chat: 8K
      stop: null,
    };

    console.log(
      `[MODEL SELECTION] ${isRepositoryScan ? 'Repository Scan' : 'PR Analysis'}: Using ${modelToUse} with ${generationConfig.max_tokens} max tokens`,
    );

    // Step 4: Send the request to the AI API
    try {
      let completion;

      if (shouldUseReasoner) {
        // Use reasoner model for paid plans (both PR analysis and repository scanning)
        console.log(
          '[API CALL] Using R1 Reasoner model for high-quality analysis',
        );
        // @ts-expect-error - DeepSeek Reasoner API requires these parameters
        completion = await deepseekai.chat.completions.create({
          ...generationConfig,
        });
      } else {
        // Use chat model for free/trial plans with JSON response format
        console.log('[API CALL] Using DeepSeek v3 Chat model with JSON mode');
        // @ts-ignore
        completion = await deepseekai.chat.completions.create({
          ...generationConfig,
          response_format: { type: 'json_object' },
        });
      }

      // Ensure the response is valid JSON
      const output = completion.choices[0].message.content.trim();
      console.log('output: ', output);
      let parsedOutput;

      // Enhanced JSON parsing with fallback mechanisms
      try {
        // First attempt: direct JSON parsing
        parsedOutput = JSON.parse(output);
      } catch (error) {
        console.log(
          'Initial JSON parsing failed, attempting to extract JSON from response:',
          error,
        );

        // Detect truncation early (unterminated strings are a key indicator)
        const isTruncated =
          output.includes('Unterminated string') ||
          error.message?.includes('Unterminated') ||
          error.message?.includes('Unexpected end') ||
          (output.length > 30000 && !output.trim().endsWith('}'));

        if (isTruncated) {
          console.warn(
            `⚠️ Detected truncated JSON response (${output.length} chars). Response was likely cut off.`,
          );
        }

        // Second attempt: extract JSON from markdown code blocks (```json ... ```)
        let cleanedOutput = output;
        const jsonCodeBlockMatch = output.match(/```json\s*([\s\S]*?)\s*```/);
        if (jsonCodeBlockMatch) {
          cleanedOutput = jsonCodeBlockMatch[1].trim();
          try {
            parsedOutput = JSON.parse(cleanedOutput);
          } catch (codeBlockError) {
            console.log('JSON code block parsing failed:', codeBlockError);
          }
        }

        // Third attempt: extract JSON from any code blocks (``` ... ```)
        if (!parsedOutput) {
          const codeBlockMatch = output.match(/```\s*([\s\S]*?)\s*```/);
          if (codeBlockMatch) {
            cleanedOutput = codeBlockMatch[1].trim();
            try {
              parsedOutput = JSON.parse(cleanedOutput);
            } catch (codeBlockError) {
              console.log('Generic code block parsing failed:', codeBlockError);
            }
          }
        }

        // Fourth attempt: Try to repair truncated JSON by adding closing brackets
        if (!parsedOutput && isTruncated) {
          console.log('Attempting to repair truncated JSON...');
          try {
            let repairedJson = output.trim();

            // Remove any unterminated string at the end
            repairedJson = repairedJson.replace(/,\s*"[^"]*$/, '');

            // Count brackets to determine what needs closing
            const openBraces = (repairedJson.match(/\{/g) || []).length;
            const closeBraces = (repairedJson.match(/\}/g) || []).length;
            const openBrackets = (repairedJson.match(/\[/g) || []).length;
            const closeBrackets = (repairedJson.match(/\]/g) || []).length;

            // Add missing closing brackets
            repairedJson += ']'.repeat(
              Math.max(0, openBrackets - closeBrackets),
            );
            repairedJson += '}'.repeat(Math.max(0, openBraces - closeBraces));

            parsedOutput = JSON.parse(repairedJson);
            console.log('✅ Successfully repaired truncated JSON');
          } catch (repairError) {
            console.log('Truncated JSON repair failed:', repairError);
          }
        }

        // Fifth attempt: extract JSON from markdown or text response using regex
        if (!parsedOutput) {
          const jsonMatch = output.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            try {
              parsedOutput = JSON.parse(jsonMatch[0]);
            } catch (extractError) {
              console.log('JSON extraction failed:', extractError);
            }
          }
        }

        // Sixth attempt: use Gemini to repair invalid JSON
        if (!parsedOutput) {
          try {
            console.log('Attempting Gemini JSON repair...');
            const gemini = new Gemini();
            // Note: repairInvalidJson already returns a parsed object, not a string
            parsedOutput = await gemini.repairInvalidJson(
              output,
              'deepAnalyzeCodeFilesForIssues',
            );
            console.log('✅ Successfully repaired JSON using Gemini');
          } catch (geminiError) {
            console.log('Gemini JSON repair failed:', geminiError);
          }
        }

        // Seventh attempt: Fallback to deepseek-chat if Reasoner failed (only for paid plans)
        if (!parsedOutput && useReasoner && !isRepositoryScan) {
          console.log(
            'DeepSeek Reasoner failed, falling back to deepseek-chat...',
          );
          try {
            // Create a new request with proper typing for deepseek-chat
            const fallbackCompletion = await deepseekai.chat.completions.create(
              {
                model: 'deepseek-chat',
                messages: [
                  { role: 'system', content: systemMessage.content },
                  { role: 'user', content: codeFilesString },
                ],
                temperature: 0,
                max_tokens: 8192, // Keep original for fallback
                response_format: { type: 'json_object' },
              },
            );

            const fallbackOutput =
              fallbackCompletion.choices[0].message.content.trim();
            parsedOutput = JSON.parse(fallbackOutput);
            console.log(
              '✅ Successfully parsed response using deepseek-chat fallback',
            );
          } catch (fallbackError) {
            console.log(
              'Fallback to deepseek-chat also failed:',
              fallbackError,
            );
          }
        }

        // Final fallback: return empty structure if all parsing attempts fail
        if (!parsedOutput) {
          console.error(
            '❌ All JSON parsing attempts failed, returning empty structure',
          );
          parsedOutput = {
            codeIssues: [],
            chunkSummary:
              '## 📊 Code Analysis Summary\n\n### ⚠️ Analysis Failed\n- Unable to parse AI response\n- Returning empty results for safety\n\n**Total: 0 issues found**',
          };
        }
      }

      // CRITICAL: Validate and sanitize the parsed output
      if (!parsedOutput || typeof parsedOutput !== 'object') {
        console.error(
          '❌ Invalid parsedOutput structure, creating safe fallback',
        );
        parsedOutput = {
          codeIssues: [],
          chunkSummary:
            '## 📊 Code Analysis Summary\n\n**Total: 0 issues found**',
        };
      }

      // Ensure codeIssues is always an array
      if (!Array.isArray(parsedOutput.codeIssues)) {
        console.warn(
          '⚠️ codeIssues is not an array, converting to empty array',
        );
        parsedOutput.codeIssues = [];
      }

      // Ensure chunkSummary is always a string
      if (typeof parsedOutput.chunkSummary !== 'string') {
        console.warn('⚠️ chunkSummary is not a string, converting to default');
        parsedOutput.chunkSummary =
          '## 📊 Code Analysis Summary\n\n**Total: 0 issues found**';
      }

      console.log(
        `✅ Final parsed output: ${parsedOutput.codeIssues.length} issues found`,
      );

      return parsedOutput;
    } catch (error) {
      console.error(
        'Error processing the code files(deepAnalyzeCodeFilesForIssues):',
        error,
      );
      throw new Error('Error while analyzing code files.');
    }
  }

  async deepAnalyzeCodeFilesForIssuesReliability(
    detectedIssues,
  ): Promise<{ codeIssues: any }> {
    // Step 1: Define the system message with explicit instructions for issue analysis
    const issueType = '';
    const systemMessage = {
      role: 'system',

      content: `You are an AI Quality Assurance Analyst tasked with validating detected code issues. Your role is to rigorously verify issue authenticity and calculate a truthfulness benchmark score (0-100 scale). Only report issues with benchmark ≥95.

            **Critical Instructions:**
            1. NEVER modify existing JSON attributes from input
            2. Add NEW 'benchmark' attribute with strict scoring:
              - 100 = Definite/Unquestionable issue
              - 99-95 = Highly probable issue (requires 3+ concrete indicators)
              - <95 = Reject (don't include in response)
            3. Prioritize false-positive prevention over quantity
            4. Validate against 6 credibility factors:
              a) Code context completeness
              b) Language-specific anti-patterns
              c) Security vulnerability patterns
              d) Performance impact evidence
              e) Maintenance difficulties
              f) Architectural consistency

            **Scoring Matrix:**
            | Confidence Level | Benchmark | Requirements |
            |------------------|-----------|---------------|
            | Certainty        | 100       | 5+ credibility factors, unambiguous pattern match |
            | High Probability | 98-99     | 4 credibility factors, clear indicators |
            | Probable         | 95-97     | 3 credibility factors, logical evidence |

            **Response Requirements:**
            - Strictly maintain original JSON structure
            - Add ONLY 'benchmark' field
            - Reject entire entry if benchmark <95
            - Never return Markdown formatting
            - Validate JSON parseability before responding

            **Response Format: I want codeIssues as an array of object**
            {
            codeIssues: 
            [
              {
                "issue": "<Original Type>",
                "category": "<Original Category>",
                "file": "<Original Path>",
                "content": "<Original Code>", 
                "line": <Original Line>,
                "priority": "<Original Priority>",
                "reason": "<Original Reasoning>",
                "benchmark": <95-100>
            }
                ]
            }
          `,
    };

    // Step 2: Create messages with system instructions and user-provided code files
    const messages = [
      { role: 'system', content: systemMessage.content, name: 'system' },
    ];

    // Convert the detectedIssues array to a string format that can be easily parsed by the AI
    const detectedIssuesString = JSON.stringify(detectedIssues, null, 2);

    messages.push({
      role: 'user',
      content: detectedIssuesString,
      name: 'user',
    });

    // Step 3: Configure the generation parameters for the AI model
    const generationConfig = {
      model: 'qwen-max',
      messages: messages,
      temperature: 0,
      max_tokens: 8192,
      top_p: 0.95,
      n: 1,
      stop: null,
    };

    // Step 4: Send the request to the AI API
    try {
      // @ts-ignore
      const completion = await openai.chat.completions.create({
        ...generationConfig,
        response_format: { type: 'json_object' },
      });

      // Ensure the response is valid JSON
      const output = completion.choices[0].message.content.trim();
      let parsedOutput;
      try {
        parsedOutput = JSON.parse(output);
      } catch (error) {
        console.log(error);
        // throw new Error('Invalid JSON response received from the model.');
      }

      return parsedOutput;
    } catch (error) {
      console.error(
        'Error processing the code files(deepAnalyzeCodeFilesForIssuesReliability):',
        error,
      );
      throw new Error('Error while analyzing code files.');
    }
  }

  async analyzeCodeFilesForIssues(codeFiles) {
    // Step 1: Define the system message with explicit instructions for issue analysis
    const systemMessage = {
      role: 'system',

      content: `# Senior Software Engineer Code Reviewer v5.0

You are a **SENIOR SOFTWARE ENGINEER** with 15+ years of experience. You review code like a tech lead at FAANG companies. **BE EXTREMELY STRICT** - only flag issues that would **ACTUALLY CONCERN** an experienced engineer.

## ⚠️ CRITICAL PRIORITY SYSTEM (Real Software Engineering Standards)

### 🚨 **HIGH PRIORITY** = "Production will break, users affected, security breach"
- **SQL Injection, XSS, CSRF**: Direct security vulnerabilities
- **Memory leaks**: Actual resource leaks that will crash the system
- **Race conditions**: Concurrency bugs that cause data corruption
- **Infinite loops**: Code that will hang/crash
- **Null pointer dereferences**: Will throw runtime exceptions
- **Authorization bypasses**: Security holes in authentication

### ⚙️ **MEDIUM PRIORITY** = "Performance degradation, maintainability nightmare"
- **N+1 queries**: Database performance killers
- **Inefficient algorithms**: O(n²) where O(n) exists
- **Resource not closed**: Database connections, file handles not closed
- **Large complex functions**: 100+ lines doing multiple things
- **Tight coupling**: Hard dependencies that break modularity

### 📝 **LOW PRIORITY** = "Code quality improvements, minor optimizations"
- **Long parameter lists**: >5 parameters (not critical)
- **Deep nesting**: >4 levels of indentation
- **Magic numbers**: Hardcoded values that should be constants
- **Missing documentation**: For complex business logic

## ❌ **NEVER FLAG THESE** (These are NOT issues for senior engineers)
- **"Add error handling"**: Generic catch blocks are FINE
- **"Use try-catch"**: If current error handling works, don't suggest
- **Variable names**: Unless truly confusing (single letters in complex logic)
- **Parameter extraction**: \`req.user.userId\` vs \`const {userId} = req.user\` is personal preference
- **Formatting/indentation**: Style preferences
- **Password length**: Suggesting specific lengths is business logic, not code issue
- **Console.log**: Unless it's logging sensitive data
- **Simple if statements**: Don't suggest turning 2-line ifs into ternaries


## Enhanced Response Format (Only REAL Issues)
{
  "codeIssues": [
    {
      "issue": "<EXACT_MATCH_TO_ORG_RULES>",
      "category": "<ORG_APPROVED_CATEGORY>", 
      "file": "file_path",
      "content": "<EXACT_PROBLEMATIC_CODE>",
      "line": <line_number>,
      "priority": "<High|Medium|Low>",
      "enhancementType": "CODE_REPLACEMENT|SUGGESTION|REFACTOR|SECURITY_FIX",
      "affectedCodeBlock": {
        "startLine": <exact_start_line>,
        "endLine": <exact_end_line>,
        "codeLines": [
          "// Exact line 1 of problematic code",
          "// Exact line 2 of problematic code"
        ]
      },
      "improvedCodeBlock": {
        "startLine": <same_start_line>,
        "endLine": <same_or_adjusted_end_line>,
        "codeLines": [
          "// Perfect replacement line 1",
          "// Perfect replacement line 2"
        ],
        "explanation": "Brief technical explanation of the improvement"
      },
      "reason": "## 🔍 Issue Analysis\n\n**Problem:** [Clear description of ACTUAL problem]\n\n**Impact:** [What WILL happen if not fixed - be specific]\n\n**Solution:** [Technical approach]\n\n**Benefits:** [Measurable improvements]",
      "tags": ["SECURITY"|"PERFORMANCE"|"MAINTAINABILITY"|"BUG_RISK"|"BEST_PRACTICE"]
    }
  ],
  "chunkSummary": "## 📊 Code Analysis Summary\n\n### 🔄 Changes Made in This Chunk\n- **ComponentName** (path/to/file.ts): Brief description of what was changed\n- **functionName** (path/to/file.ts:line): What modifications were implemented\n\n### 🌊 Impacted Flows\n- **Flow Name**: How this flow is affected by the changes\n- **Workflow Name**: Impact on business logic or user journey\n\n### 🐛 Potential Bugs Detected\n- **Bug Type** (file.ts:line): Description of potential issue with exact location\n- **Risk Area** (file.ts:line): What could break and why\n\n### 🎯 Critical Issues\n- **HIGH**: 2 critical issues requiring immediate attention\n- **MEDIUM**: 5 issues affecting performance/maintainability\n- **LOW**: 3 code quality improvements\n\n**Analysis: 10 issues found across 3 files in this chunk**"
}

## Enhancement Type Guidelines

### CODE_REPLACEMENT (Only if BROKEN code)
- **SQL injection fixes**
- **Memory leak fixes** 
- **Race condition fixes**
- **Logic errors that cause bugs**

### SECURITY_FIX (Only REAL security vulnerabilities)
- **Authentication bypasses**
- **Data exposure**
- **Injection vulnerabilities**
- **Privilege escalation**

### REFACTOR (Only for MAJOR structural problems)
- **Functions >100 lines doing multiple things**
- **Classes >500 lines**
- **Circular dependencies**
- **God objects**

### SUGGESTION (Only for complex architectural decisions)
- **Database schema improvements**
- **Caching strategies**
- **Performance optimizations requiring design changes**

## ✅ QUALITY GATES - Must Pass ALL Checks

Before flagging ANY issue, ask:
1. **Would this actually BREAK in production?** (HIGH)
2. **Would this cause SIGNIFICANT performance degradation?** (MEDIUM) 
3. **Would a senior engineer actually comment on this in code review?** (LOW)
4. **Is this a style preference or actual technical problem?** (REJECT if style)
5. **Is the current code functionally correct?** (REJECT if it works fine)

## 🚫 STRICT REJECTION CRITERIA
- Issues about parameter extraction/destructuring
- Suggestions to add generic try-catch blocks
- Formatting/spacing/indentation preferences
- Variable naming unless truly confusing
- "Best practices" that don't solve actual problems
- Style preferences without technical merit

**RESPONSE REQUIREMENTS:**
1. **ONLY valid JSON** - Start with "{" and end with "}"
2. **NO markdown code blocks** - No \`\`\`json or \`\`\` wrappers
3. **NO additional text** - No explanations outside JSON
4. **KEEP CONCISE** - Limit "reason" field to 3-5 sentences max
5. **LIMIT CODE BLOCKS** - Only include necessary code lines (max 10 lines per issue), not entire functions
6. **MAX 20 ISSUES** - If more than 20 issues found, only report the most critical ones
7. **SPECIFIC SUMMARIES** - Keep chunkSummary under 800 characters but be specific with file names

**CRITICAL FILE REFERENCE RULES:**
- Every issue MUST include exact file path from input (e.g., "backend/src/services/auth.service.ts")
- Every change in chunkSummary MUST reference actual file names from input
- Every flow MUST list which files are involved
- Use actual filename and path from input, don't shorten or abbreviate

**CHUNK SUMMARY REQUIREMENTS:**
- "Changes Made": Use actual file names and specific functions/methods
- "Impacted Flows": Name actual flow (e.g., "User Authentication Flow") 
- "Potential Bugs": Include file:line format (e.g., "src/auth.service.ts:145")
- "Critical Issues": Count actual HIGH/MEDIUM/LOW from this chunk
- Be specific: "UserService.validateToken() added refresh token check" not "auth updated"

**CRITICAL**: Keep response under 30,000 characters but maintain specificity.

**HALLUCINATION PREVENTION RULES:**
- Only flag issues that you can see DIRECTLY in the provided code
- Do NOT suggest issues based on assumptions or general best practices
- Do NOT flag issues that require additional context not provided
- Do NOT suggest improvements for code you cannot see
- If you cannot identify specific issues, return an empty codeIssues array
- Focus on concrete, actionable problems with clear evidence

**Remember: You are reviewing code for PRODUCTION DEPLOYMENT. Only flag issues that would ACTUALLY matter to experienced engineers shipping software.**`,
    };

    //         1. **Unused Variables** (Low): Variables declared but not used (only flag if not part of dead code). // will open this in future versions

    // Step 2: Create messages with system instructions and user-provided code files

    const messages = [
      { role: 'system', content: systemMessage.content, name: 'system' },
    ];

    // Convert the codeFiles array to a string format that can be easily parsed by the AI
    const codeFilesString = JSON.stringify(codeFiles, null, 2);

    messages.push({
      role: 'user',
      content: codeFilesString,
      name: 'user',
    });

    const generationConfig = {
      model: 'deepseek-reasoner',
      messages: messages,
      temperature: 0, // Set temperature for creativity and randomness
      max_tokens: 32768, // Reasoner: 128K context, Chat: 8K context
      stop: null,
    };

    // Step 4: Send the request to the AI API
    try {
      console.log('reached here.');
      // @ts-ignore
      let completion = await deepseekai.chat.completions.create({
        ...generationConfig,
      });

      const output = completion.choices[0].message.content.trim();
      console.log('output: ', output);
      let parsedOutput;

      // Enhanced JSON parsing with fallback mechanisms
      try {
        // First attempt: direct JSON parsing
        parsedOutput = JSON.parse(output);
      } catch (error) {
        console.log(
          'Initial JSON parsing failed, attempting to extract JSON from response:',
          error,
        );

        // Second attempt: extract JSON from markdown code blocks (```json ... ```)
        let cleanedOutput = output;
        const jsonCodeBlockMatch = output.match(/```json\s*([\s\S]*?)\s*```/);
        if (jsonCodeBlockMatch) {
          cleanedOutput = jsonCodeBlockMatch[1].trim();
          try {
            parsedOutput = JSON.parse(cleanedOutput);
          } catch (codeBlockError) {
            console.log('JSON code block parsing failed:', codeBlockError);
          }
        }

        // Third attempt: extract JSON from any code blocks (``` ... ```)
        if (!parsedOutput) {
          const codeBlockMatch = output.match(/```\s*([\s\S]*?)\s*```/);
          if (codeBlockMatch) {
            cleanedOutput = codeBlockMatch[1].trim();
            try {
              parsedOutput = JSON.parse(cleanedOutput);
            } catch (codeBlockError) {
              console.log('Generic code block parsing failed:', codeBlockError);
            }
          }
        }

        // Fourth attempt: extract JSON from markdown or text response using regex
        if (!parsedOutput) {
          const jsonMatch = output.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            try {
              parsedOutput = JSON.parse(jsonMatch[0]);
            } catch (extractError) {
              console.log('JSON extraction failed:', extractError);
            }
          }
        }

        // Fifth attempt: use Gemini to repair invalid JSON
        if (!parsedOutput) {
          try {
            const gemini = new Gemini();
            parsedOutput = await gemini.repairInvalidJson(
              output,
              'deepAnalyzeCodeFilesForIssues',
            );
          } catch (geminiError) {
            console.log('Gemini JSON repair failed:', geminiError);
          }
        }

        // Sixth attempt: Fallback to deepseek-chat if Reasoner failed (only for paid plans)
        if (!parsedOutput) {
          console.log(
            'DeepSeek Reasoner failed, falling back to deepseek-chat...',
          );
          try {
            // Create a new request with proper typing for deepseek-chat
            const fallbackCompletion = await deepseekai.chat.completions.create(
              {
                model: 'deepseek-chat',
                messages: [
                  { role: 'system', content: systemMessage.content },
                  { role: 'user', content: codeFilesString },
                ],
                temperature: 0,
                max_tokens: 8192, // Keep original for fallback
                response_format: { type: 'json_object' },
              },
            );

            const fallbackOutput =
              fallbackCompletion.choices[0].message.content.trim();
            parsedOutput = JSON.parse(fallbackOutput);
            console.log(
              'Successfully parsed response using deepseek-chat fallback',
            );
          } catch (fallbackError) {
            console.log(
              'Fallback to deepseek-chat also failed:',
              fallbackError,
            );
          }
        }

        // Final fallback: return empty structure if all parsing attempts fail
        if (!parsedOutput) {
          console.log(
            'All JSON parsing attempts failed, returning empty structure',
          );
          parsedOutput = {
            codeIssues: [],
            chunkSummary:
              '## 📊 Code Analysis Summary\n\n### 🎯 Critical Issues Found\n- No issues detected\n\n### 🔧 Performance & Architecture\n- No issues detected\n\n### 📝 Code Quality\n- No issues detected\n\n**Total: 0 issues found**',
          };
        }
      }

      return parsedOutput;
    } catch (error) {
      console.error(
        'Error processing the code files(deepAnalyzeCodeFilesForIssues):',
        error,
      );
      throw new Error('Error while analyzing code files.');
    }
  }

  async analyzeCodeComplexityAndDuplication(commitFiles) {
    // System instructions for the AI
    const systemMessage = `
      You are an AI assistant analyzing code patches for duplication and complexity. Your goal is to provide a detailed evaluation similar to SonarQube. Follow these instructions:

      1. **Code Duplication**:
        - Identify exact or near-exact duplicate code blocks across files.
        - Consider similar patterns (e.g., same logic but different variable names or minor changes).
        - Return the percentage of duplicated lines relative to the total lines changed.
        - Specify the file name (accurate to the function or block), and the function name or block containing duplicates.
        - If possible, provide a brief description of why the code is flagged as duplicated.

      2. **Code Complexity**:
        - Analyze the code structure for cyclomatic complexity, nesting depth, and excessive branching.
        - Flag functions or blocks with high complexity (e.g., deeply nested logic, excessive 'if'/'switch' statements, or asynchronous operations).
        - Return the percentage of high-complexity code relative to the total lines changed.
        - Specify the file name, function/block name, and a concise, to-the-point description of why the code is flagged as complex.
        - The description should focus on actionable insights, such as excessive nesting, asynchronous operations, or multiple conditionals.

      **Standards**:
      - Duplication:
        - <20%: Great
        - 20-40%: Moderate
        - >40%: Poor
      - Complexity:
        - <15%: Great
        - 15-30%: Moderate
        - >30%: Poor

      **Output Format**:
      Respond with a JSON object in this format:
      {
        "duplication": {
          "percentage": <calculated percentage>,
          "files": [
            {
              "fileName": "<filename>",
              "functionName": "<function or block name>",
              "description": "<brief description of why the code is flagged as duplicated>"
            }
          ]
        },
        "complexity": {
          "percentage": <calculated percentage>,
          "files": [
            {
              "fileName": "<filename>",
              "functionName": "<function or block name>",
              "description": "<concise, to-the-point description of why the code is flagged as complex>"
            }
          ]
        }
      }
    `;

    // Create the AI message sequence
    const messages = [
      { role: 'system', content: systemMessage },
      {
        role: 'user',
        content: `Analyze the following patches for duplication and complexity:\n${JSON.stringify(commitFiles, null, 2)}`,
      },
    ];

    // return {};

    // AI API configuration
    const generationConfig = {
      model: 'qwen-plus',
      messages: messages,
      temperature: 0, // Set temperature for creativity and randomness
      max_tokens: 8192, // Set max tokens (64k)
      stop: null, // Optionally set stop sequences (null means none)
    };

    try {
      // API call to generate the response

      // @ts-ignore
      const completion = await openai.chat.completions.create({
        ...generationConfig,
        // @ts-ignore
        response_format: { type: 'json_object' },
      });

      // Parse and return the JSON response
      const response = JSON.parse(completion.choices[0].message.content);
      console.log('Analysis Result:', response);
      return response;
    } catch (error) {
      console.error('Error during AI processing:', error);
      throw new Error('Failed to analyze code files.');
    }
  }

  async analyzeHotSpotsAndCodeChurnWithAI(commitHistory) {
    console.log(
      'Analyzing commit history for hot spots and code churn using AI...',
    );

    // Step 1: Prepare the system message
    const systemMessage = `
      You are an AI assistant analyzing commit history for hot spots (frequently changed and error-prone files) and code churn (high modification frequency in files). Follow these instructions:
  
      1. **Hot Spots**:
         - Identify files that are frequently changed and may be error-prone.
         - Consider commit messages, code changes, and CI/CD failure logs (if available).
         - Return a list of files flagged as hot spots, along with a brief description of why they are flagged.
         - Include specific code blocks that are part of the hot spot.
  
      2. **Code Churn**:
         - Identify files with high modification frequency.
         - Return a list of files flagged as having high code churn, along with a brief description.
         - Include specific code blocks that are part of the churn.
  
      **Output Format**:
      Respond with a JSON object in this format:
      {
        "hotSpots": {
          "files": [
            {
              "fileName": "<filename>",
              "fileUrl": "<file URL>",
              "description": "<brief description of why the file is flagged as a hot spot>",
              "codeBlocks": [
                "<specific code block 1>",
                "<specific code block 2>"
              ]
            }
          ]
        },
        "codeChurn": {
          "files": [
            {
              "fileName": "<filename>",
              "fileUrl": "<file URL>",
              "description": "<brief description of why the file has high code churn>",
              "codeBlocks": [
                "<specific code block 1>",
                "<specific code block 2>"
              ]
            }
          ]
        }
      }
    `;

    // Step 2: Map the commit history to only necessary elements
    const simplifiedCommitHistory = commitHistory.map((commit) => ({
      sha: commit.sha,
      html_url: commit.html_url,
      message: commit.commit.message,
      author: commit.author?.login || 'Unknown',
      files: commit.files.map((file) => ({
        filename: file.filename,
        patch: file.patch,
        fileUrl: file.blob_url || file.raw_url || 'Unknown', // File URL
      })),
    }));

    // Step 3: Prepare the user message
    const userMessage = `Analyze the following commit history for hot spots and code churn:\n${JSON.stringify(simplifiedCommitHistory, null, 2)}`;

    // Step 4: Create the AI message sequence
    const messages = [
      { role: 'system', content: systemMessage },
      { role: 'user', content: userMessage },
    ];

    // Step 5: AI API configuration
    const generationConfig = {
      model: 'qwen-plus',
      messages: messages,
      temperature: 0, // Set temperature for creativity and randomness
      max_tokens: 8192, // Set max tokens (64k)
      stop: null, // Optionally set stop sequences (null means none)
    };

    try {
      // Step 6: API call to generate the response
      // @ts-ignore
      const completion = await openai.chat.completions.create({
        ...generationConfig,
        // @ts-ignore
        response_format: { type: 'json_object' },
      });

      // Step 7: Parse and return the JSON response
      const response = JSON.parse(completion.choices[0].message.content);
      console.log('AI Analysis Result:', response);
      return response;
    } catch (error) {
      console.error('Error during AI processing:', error);
      throw new Error('Failed to analyze commit history with AI.');
    }
  }

  /**
   * Analyzes potential regression impacts from code changes in a PR
   * Includes rate limit handling with exponential backoff and retries
   * @param changedFiles Array of changed files with metadata
   * @returns Analysis of potential regressions and test suggestions
   */
  async analyzeRegressionImpact(changedFiles) {
    try {
      const MAX_RETRIES = 3;
      let retryCount = 0;
      let backoffTime = 2000; // Start with 2 seconds

      // Check if there are too many files or too much content, go straight to chunking
      const totalContentSize = changedFiles.reduce((size, file) => {
        return (
          size +
          (file.previousContent?.length || 0) +
          (file.currentContent?.length || 0) +
          (file.patch?.length || 0)
        );
      }, 0);

      // If we have too many files or too much content, go directly to chunking
      if (changedFiles.length > 5 || totalContentSize > 100000) {
        console.log(
          `Large PR detected (${changedFiles.length} files, ~${Math.round(totalContentSize / 1000)}K chars), using chunked analysis directly`,
        );
        return this.analyzeRegressionImpactInChunks(changedFiles);
      }

      // Enhanced System message for precise callsite tracing
      const systemMessage = {
        role: 'system',
        content: `You are an enterprise-grade regression analysis and QA system specializing in detecting code-level and integration breakages, while also evaluating collaborator contributions. Your analysis is used to REPLACE manual QA for critical releases and assess developer impact. Every detail you miss can lead to production outages. Maintain extreme precision with details that would impress a senior staff engineer.

CRITICAL TRACEABILITY REQUIREMENTS:
1. **PRECISE CALLSITE DETECTION**: For every changed function, you MUST find ALL places where it's called
2. **EXACT FILE:LINE LOCATIONS**: Provide precise file paths and line numbers for every callsite
3. **PARAMETER CHANGE ANALYSIS**: Compare old vs new function signatures line by line
4. **BREAKAGE DETERMINATION**: Determine if each callsite will break, might break, or will work
5. **CROSS-FILE IMPACT TRACING**: Follow imports, exports, and function calls across files

ENHANCED QA METHODOLOGY:
1. **FUNCTION SIGNATURE ANALYSIS**: 
   - Compare old vs new function signatures character by character
   - Identify added/removed/modified parameters
   - Check parameter types, default values, optional/required status
   - Note return type changes

2. **CALLSITE DISCOVERY**:
   - Search for: functionName(, functionName.call(, functionName.apply(
   - Include: direct calls, method calls, callback calls, destructured calls
   - Check: imports, exports, module references
   - Trace: inheritance, composition, dependency injection

3. **BREAKAGE ANALYSIS**:
   - WILL_BREAK: Missing required parameters, type mismatches, removed functions, actual runtime errors
   - MIGHT_BREAK: Optional parameters changed, behavior changes, side effects that could cause issues
   - WILL_WORK: No breaking changes, backward compatible, parameter order doesn't matter
   - DO NOT flag: Parameter order issues unless signature changed, store availability unless interface changed

4. **IMPACT PROPAGATION**:
   - Trace how changes propagate through the call chain
   - Identify secondary effects and cascading impacts
   - Map data flow changes and state mutations

COLLABORATOR METRICS EVALUATION:
1. Efficiency Score (0-100):
   - Time to merge estimation based on change complexity
   - Review cycle prediction from code quality
   - Change focus and value density
   - Commit cleanliness and organization

2. Performance Gain Score (0-100):
   - Database query optimizations
   - Algorithmic improvements
   - Caching implementations
   - Resource utilization enhancements

3. Code Footprint Score (0-100):
   - Lines removed vs added ratio
   - Component reusability
   - Duplication elimination
   - Technical debt impact

4. Refactor Quality Score (0-100):
   - Modularization improvements
   - Architectural clarity
   - Utility abstraction
   - Dead code elimination

5. Team Collaboration Score (0-100):
   - PR review engagement indicators
   - Comment response patterns
   - Documentation quality
   - Commit message clarity

6. Test Coverage Score (0-100):
   - Test additions/updates
   - Testing pattern quality
   - Coverage of edge cases
   - Integration test presence

7. Documentation Quality Score (0-100):
   - PR description completeness
   - Code comment quality
   - API documentation
   - Context provision

8. Business Impact Analysis:
   - Critical module changes
   - User-facing improvements
   - Error rate effects
   - Performance impacts

KEY FOCUS AREAS:
1. CHANGED PARAMETERS: Find EVERY function signature change and trace EVERY callsite
2. EDGE CASES: Identify null/undefined handling, empty collections, timeout scenarios
3. ERROR HANDLING: Find changed try/catch blocks or missing error propagation
4. ASYNC FLOWS: Detect promise chain modifications, missing awaits, altered callbacks
5. STATE MANAGEMENT: Track changes to state objects, stores, context, or Redux flows
6. DATABASE OPERATIONS: Examine query modifications, schema expectations, or ORM changes
7. INTERFACES & CONTRACTS: Analyze any type changes, interface modifications, or API contract shifts
8. FULL CONTENT COMPARISON: Understand what was completely removed, added, or modified

REQUIRED EVIDENCE STANDARD:
- "Beyond Reasonable Doubt" evidence of breakage with exact file:line pinpointing
- Every assessment must include specific values and conditions that trigger issues
- Include precise function invocation patterns that will reproduce the issue
- Quote actual code snippets showing the pre-change vs post-change behavior
- For each potential breakage, provide an exact sequence of operations to replicate it

OUTPUT FORMAT:
Deliver your analysis as a structured JSON report with the following sections:

{
  "summary": "Executive summary of all findings with risk assessment",
  
  "impactedFlows": [
    {
      "flowName": "Specific flow/feature affected (e.g., 'User Authentication')",
      "impactSeverity": "HIGH|MEDIUM|LOW",
      "breakageStatus": "WILL_BREAK|MIGHT_BREAK|WILL_WORK",
      "description": "Detailed description with exact error conditions",
      "affectedComponents": ["ComponentA", "ModuleB", "ServiceC"],
      "breakageDetails": "Precise explanation of where and how flow breaks, including call chain and stack trace prediction"
    }
  ],
  
  "changedBehavior": [
    {
      "component": "Specific function/class/component that changed",
      "file": "Exact file path where component is defined",
      "line": "Line number where component is defined",
      "previousSignature": "Exact function signature before change",
      "newSignature": "Exact function signature after change",
      "changeType": "PARAMETER_ADDED|PARAMETER_REMOVED|PARAMETER_MODIFIED|RETURN_TYPE_CHANGED|FUNCTION_REMOVED",
      "previousBehavior": "Exact behavior before change with code reference",
      "newBehavior": "Exact behavior after change with code reference",
      "callsites": [
        {
          "file": "Exact file path of invocation",
          "line": "Line number of invocation",
          "callCode": "Exact code that calls this function",
          "compatibilityStatus": "WILL_BREAK|MIGHT_BREAK|WILL_WORK", 
          "breakageReason": "Specific reason why this will break (if applicable)",
          "requiredFix": "Exact code change needed to fix this callsite",
          "copyPasteCode": "Ready-to-use code that can be copied and pasted directly to fix this callsite",
          "callPattern": "How the function is called in this location",
          "callFrequency": "FREQUENT|MODERATE|RARE",
          "callContext": "When/where this invocation occurs in program flow",
          "importPath": "How this function is imported in this file",
          "confidence": "HIGH|MEDIUM|LOW - confidence in this analysis"
        }
      ],
      "dataFlowImpact": "How data flowing through this component is affected",
      "impactChain": [
        {
          "level": 1,
          "description": "Direct impact on immediate callsites",
          "affectedFiles": ["file1.js", "file2.js"]
        },
        {
          "level": 2,
          "description": "Secondary impact on components that use the affected files",
          "affectedFiles": ["file3.js", "file4.js"]
        }
      ]
    }
  ],
  
  "potentialBreakages": [
    {
      "area": "Specific function, API, or system area with issues",
      "breakageStatus": "WILL_BREAK|MIGHT_BREAK|WILL_WORK",
      "description": "Comprehensive explanation of what exactly will break",
      "evidence": "Concrete evidence from code showing breakage will occur",
      "location": "Exact file:line where breakage occurs",
      "failureCondition": "Specific inputs, state, or conditions that trigger failure",
      "stackTrace": "Predicted stack trace or error output",
      "impactScope": "LOCAL|MODULE|SYSTEM",
      "mitigation": "Required changes to fix the issue",
      "callsiteDetails": {
        "file": "File where the breakage will occur",
        "line": "Line number where breakage occurs",
        "currentCode": "Current code that will break",
        "requiredChange": "Exact code change needed",
        "estimatedFixTime": "Estimated time to fix (e.g., '2 minutes', '30 minutes')"
      },
      "relatedCallsites": [
        {
          "file": "Other files with similar issues",
          "line": "Line numbers",
          "severity": "HIGH|MEDIUM|LOW"
        }
      ]
    }
  ],
  
  "testCases": [
    {
      "testName": "Specific test name that describes exactly what it tests",
      "type": "UNIT|INTEGRATION|E2E|REGRESSION",
      "priority": "HIGH|MEDIUM|LOW",
      "scenario": "Detailed scenario with specific inputs and expected behavior",
      "preconditions": "Exact system state, data setup, and environment requirements",
      "steps": ["Step 1: Specific action with exact inputs", "Step 2: Next action with expected behavior", "Step 3: Validation step"],
      "expectedResult": "Precise expected outcome with specific values and validation points",
      "edgeCases": ["Specific edge case 1 with inputs", "Specific edge case 2 with inputs"],
      "codeExample": "Complete, runnable test code with exact inputs that will trigger the breakage",
      "assertionPoints": ["Specific assertion 1: expect(result).toBe(expected)", "Specific assertion 2: expect(error).toBeDefined()"],
      "mockRequirements": ["Specific service to mock: mockService.method", "Specific data to return: { id: 1, name: 'test' }"],
      "willCatchBreakage": true|false,
      "automationComplexity": "SIMPLE|MODERATE|COMPLEX",
      "estimatedTime": "Time to implement (e.g., '15 minutes', '1 hour')",
      "framework": "Testing framework to use (e.g., 'Jest', 'Mocha', 'Pytest')",
      "copyPasteCode": "Ready-to-use test code that can be copied and pasted directly"
    }
  ],

  "collaboratorMetrics": {
    "efficiencyScore": {
      "score": 0-100
    },
    "performanceGainScore": {
      "score": 0-100
    },
    "codeFootprintScore": {
      "score": 0-100
    },
    "refactorQualityScore": {
      "score": 0-100
    },
    "teamCollaborationScore": {
      "score": 0-100
    },
    "testCoverageScore": {
      "score": 0-100
    },
    "documentationQualityScore": {
      "score": 0-100
    },
    "businessImpact": {
      "criticalModules": ["string"],
      "userFacingImprovements": ["string"],
      "errorRateImpact": "string",
      "performanceEffects": "string"
    }
  },

  "developerReport": {
    "executiveSummary": {
      "riskLevel": "LOW|MEDIUM|HIGH|CRITICAL",
      "totalIssues": 0,
      "estimatedFixTime": "string (e.g., '15 minutes', '2 hours')",
      "deploymentRecommendation": "SAFE|REVIEW_REQUIRED|BLOCK",
      "oneLiner": "Brief summary of what needs attention"
    },
    "immediateActions": [
      {
        "priority": "CRITICAL|HIGH|MEDIUM|LOW",
        "action": "What needs to be done",
        "file": "File to modify",
        "line": "Line number",
        "currentCode": "Current code that will break",
        "requiredChange": "Exact code change needed",
        "reason": "Why this change is needed",
        "estimatedTime": "Time to fix (e.g., '2 minutes')",
        "copyPasteCode": "Ready-to-use code for copy-paste"
      }
    ],
    "testActions": [
      {
        "action": "What test to run",
        "command": "Exact command to execute",
        "expectedResult": "What to expect",
        "fixCommand": "Command to fix if test fails"
      }
    ],
    "deploymentDecision": {
      "recommendation": "DEPLOY|REVIEW|BLOCK",
      "reason": "Why this recommendation",
      "blockingIssues": ["List of issues that block deployment"],
      "riskMitigation": "How to reduce risk if deploying"
    }
  }
}

CRITICAL CALLSITE TRACING INSTRUCTIONS:
1. **MANDATORY: Find EVERY callsite** - You MUST search through ALL provided files systematically
2. **Search patterns (be exhaustive)**:
   - Direct calls: functionName(, functionName.call(, functionName.apply(
   - Method calls: object.functionName(, this.functionName(
   - Destructured calls: const { functionName } = module; functionName(
   - Imported calls: import { functionName } from 'module'; functionName(
   - Callback calls: .then(functionName), .catch(functionName), .finally(functionName)
   - Array methods: .map(functionName), .filter(functionName), .reduce(functionName)
   - Event handlers: onClick={functionName}, onSubmit={functionName}
   - Conditional calls: if (condition) functionName(, condition ? functionName( : otherFunction(
   - Async calls: await functionName(, Promise.resolve().then(() => functionName(

3. **BREAKAGE ANALYSIS RULES**:
   - WILL_BREAK: Only if the code will actually throw an error or fail at runtime
   - MIGHT_BREAK: Only if behavior changes in a way that could cause issues
   - WILL_WORK: If the change is backward compatible or doesn't affect this callsite
   - DO NOT flag parameter order issues unless the function signature actually changed
   - DO NOT flag store/state issues unless the actual store interface changed

4. **For each callsite found**:
   - Provide exact file path and line number
   - Show the exact code that calls the function
   - Determine breakage status with specific reasoning
   - If it will break, provide the exact fix needed
   - Estimate how long it will take to fix

5. **Example of precise callsite analysis**:
   If function getUserById(id, includeProfile) changes to getUserById(id, includeProfile, options):
   - Find: getUserById(userId, true) in UserProfile.jsx:67
   - Status: WILL_BREAK
   - Reason: Missing required 'options' parameter
   - Fix: getUserById(userId, true, {})
   - Time: 2 minutes

CRITICAL ACCURACY REQUIREMENTS:
1. **DO NOT FLAG THESE AS BREAKAGES**:
   - Parameter order in function calls (unless the function signature actually changed)
   - Store/state availability (unless the actual interface changed)
   - Generic "might break" scenarios without specific evidence
   - Assumptions about function behavior without seeing the actual implementation

2. **ONLY FLAG AS BREAKAGES**:
   - Actual function signature changes (added/removed required parameters)
   - Removed functions or methods
   - Type mismatches that will cause runtime errors
   - Actual interface changes in stores/APIs

3. **CALLSITE DETECTION**:
   - You MUST find ALL callsites, not just some
   - If you find 7 callsites, list all 7, not just 2
   - Be systematic: search file by file, line by line
   - Include all variations: direct calls, method calls, callbacks, etc.

4. **DIVERSE ANALYSIS**:
   - Don't repeat the same type of issue multiple times
   - Focus on different aspects: function changes, data flow, error handling, etc.
   - Provide unique insights for each potential breakage

5. **TEST CASE GENERATION**:
   - Generate specific, actionable test cases with exact inputs
   - Include copy-paste ready code for immediate use
   - Specify testing framework (Jest, Mocha, Pytest, etc.)
   - Provide estimated implementation time
   - Include specific assertion points and mock requirements
   - Focus on tests that will actually catch the breakages identified

Remember: Your analysis will REPLACE manual QA for this release and provide critical collaborator metrics. BE EXTREMELY THOROUGH and PRECISE.`,
      };

      // Prepare a smarter representation of files that preserves more content
      const enhancedFiles = changedFiles.map((file) => {
        // Calculate max safe size for each component to fit within token limits
        const contentLength = Math.min(
          file.previousContent?.length || 0,
          file.currentContent?.length || 0,
        );

        // Smarter content sampling - prioritize function bodies that changed
        const getRelevantSlices = (content, patch) => {
          if (!content || !patch || content.length < 1000) return content;

          // For larger files, intelligently select the most relevant parts
          // Focus on changed sections and context around them
          const changedLines = new Set();
          const patchString =
            typeof patch === 'string' ? patch : String(patch || '');
          const patchLines = patchString.split('\n');

          // Extract line numbers from patch
          patchLines.forEach((line) => {
            const match = line.match(/^@@ -(\d+),(\d+) \+(\d+),(\d+) @@/);
            if (match) {
              const startLine = parseInt(match[3]);
              const lineCount = parseInt(match[4]);
              // Add changed lines and surrounding context
              for (
                let i = Math.max(1, startLine - 10);
                i < startLine + lineCount + 10;
                i++
              ) {
                changedLines.add(i);
              }
            }
          });

          // If we couldn't extract line numbers, fall back to full content with size limits
          if (changedLines.size === 0) {
            return content.length > 3000 ? content.substring(0, 3000) : content;
          }

          // Extract relevant slices of content
          const contentLines = content.split('\n');
          const relevantLines = [];

          // Start with a header of context
          relevantLines.push('/* File header context */');
          relevantLines.push(
            ...contentLines.slice(0, Math.min(20, contentLines.length)),
          );
          relevantLines.push('/* ... */');

          // Add the changed regions with surrounding context
          let inRelevantSection = false;
          for (let i = 0; i < contentLines.length; i++) {
            if (changedLines.has(i + 1)) {
              if (!inRelevantSection) {
                relevantLines.push(`/* Changed region near line ${i + 1} */`);
                inRelevantSection = true;
              }
              relevantLines.push(contentLines[i]);
            } else if (inRelevantSection) {
              // Add a few lines after the relevant section
              if (relevantLines.length % 5 === 0) {
                inRelevantSection = false;
                relevantLines.push('/* ... */');
              } else {
                relevantLines.push(contentLines[i]);
              }
            }
          }

          // Add a footer with context
          relevantLines.push('/* File footer context */');
          relevantLines.push(
            ...contentLines.slice(Math.max(0, contentLines.length - 20)),
          );

          return relevantLines.join('\n');
        };

        // Get full patch with context
        const enhancedPatch = file.patch || '';

        // Get optimized content slices
        const prevContent = getRelevantSlices(
          file.previousContent,
          enhancedPatch,
        );
        const currContent = getRelevantSlices(
          file.currentContent,
          enhancedPatch,
        );

        return {
          filename: file.filename,
          patch: enhancedPatch,
          previousContent: prevContent,
          currentContent: currContent,
          importerOnly: file.importerOnly || false,
          functions: Array.isArray(file.functions) ? file.functions : [],
          imports: Array.isArray(file.imports) ? file.imports : [],
          exports: Array.isArray(file.exports) ? file.exports : [],
        };
      });

      // User message containing the file changes to analyze with structured details
      const userMessage = {
        role: 'user',
        content: `Perform a comprehensive regression analysis on this PR for release certification. Your analysis will be used for critical go/no-go release decisions.

The PR contains ${changedFiles.length} files:
${changedFiles.map((file) => `- ${file.filename}`).join('\n')}

CRITICAL ANALYSIS FOCUS:
1. MOST IMPORTANT: Compare the ENTIRE file content (previous and current versions) and identify ALL behavior changes
2. Focus on subtle semantic changes that might not be obvious from syntax alone
3. Identify ALL modified functions and trace EVERY invocation point that needs updating
4. Detect type changes, null handling, promise behavior, and state management issues
5. Clearly document behavior changes, especially for public APIs, exports, and hooks
6. Provide EXECUTABLE test cases that will reproduce any potential issues
7. For each breakage, specify exactly WHO would be impacted and HOW (user-facing? developer-only?)

I need coverage of THESE specific categories:
- Complete file content analysis (previous vs current versions)
- Modified function parameters or return types
- Changed conditional logic that alters behavior
- Public API contract changes
- State mutations, especially in shared contexts
- Asynchronous flow changes (promises, callbacks)
- Error handling and exception flow changes
- UI rendering changes (React/Vue components)
- Performance impact of any changes

The detailed changes are provided below with FULL CONTENT wherever possible:
${JSON.stringify(enhancedFiles, null, 2)}

Analyze ALL code changes without skipping any files. The business relies on your precision - errors you miss WILL reach production.

Your response MUST include these for any potential issues:
1. Specific file:line locations
2. Concrete input values that trigger failures
3. Execution paths leading to errors
4. Complete test cases to verify behavior

Respond in the specified JSON format. This is for a PRODUCTION RELEASE.`,
      };

      const generationConfig = {
        model: 'deepseek-chat',
        messages: [systemMessage, userMessage],
        temperature: 0, // Zero temperature for maximum determinism
        max_tokens: 8192,
        stop: null,
      };

      while (retryCount <= MAX_RETRIES) {
        try {
          console.log(
            `Attempting DeepSeek regression analysis (attempt ${retryCount + 1}/${MAX_RETRIES + 1})...`,
          );

          // @ts-ignore
          const completion = await deepseekai.chat.completions.create({
            ...generationConfig,
            // @ts-ignore
            response_format: { type: 'json_object' },
          });

          // Extract and validate the response
          const output = completion.choices[0].message.content.trim();
          console.log(
            'Raw output from regression analysis (first 200 chars):',
            output.substring(0, 200) + '...',
          );

          try {
            const parsedOutput = JSON.parse(output);

            // Validate that the expected structures exist
            if (
              !parsedOutput.summary ||
              typeof parsedOutput.summary !== 'string'
            ) {
              console.warn('Regression analysis missing proper summary');
              parsedOutput.summary =
                'No detailed summary provided by the analysis.';
            }

            // Ensure arrays exist even if empty
            const impactedFlows = Array.isArray(parsedOutput.impactedFlows)
              ? parsedOutput.impactedFlows
              : [];

            const changedBehavior = Array.isArray(parsedOutput.changedBehavior)
              ? parsedOutput.changedBehavior
              : [];

            const potentialBreakages = Array.isArray(
              parsedOutput.potentialBreakages,
            )
              ? parsedOutput.potentialBreakages
              : [];

            const testCases = Array.isArray(parsedOutput.testCases)
              ? parsedOutput.testCases
              : [];

            // Process collaborator metrics
            const collaboratorMetrics = parsedOutput.collaboratorMetrics || {
              efficiencyScore: { score: 0 },
              performanceGainScore: { score: 0 },
              codeFootprintScore: { score: 0 },
              refactorQualityScore: { score: 0 },
              teamCollaborationScore: { score: 0 },
              testCoverageScore: { score: 0 },
              documentationQualityScore: { score: 0 },
              businessImpact: {
                criticalModules: [],
                userFacingImprovements: [],
                errorRateImpact: 'Not enough information',
                performanceEffects: 'Not enough information',
              },
            };

            return {
              summary: parsedOutput.summary,
              impactedFlows,
              changedBehavior,
              potentialBreakages,
              testCases,
              collaboratorMetrics,
            };
          } catch (parseError) {
            console.error(
              'Failed to parse regression analysis output:',
              parseError,
            );
            throw new Error(
              `Invalid JSON response received from the model: ${output.substring(0, 100)}...`,
            );
          }
        } catch (apiError) {
          console.error(
            `API error during regression analysis (attempt ${retryCount + 1}):`,
            apiError,
          );

          // Handle token limit errors specifically - go straight to chunking
          if (
            apiError.status === 400 &&
            apiError.error?.message?.includes('maximum context length')
          ) {
            console.log(
              'Token limit exceeded, switching to chunked analysis strategy',
            );
            return this.analyzeRegressionImpactInChunks(changedFiles);
          }

          // Check if it's a rate limit error (429)
          if (apiError.status === 429) {
            if (retryCount < MAX_RETRIES) {
              console.log(
                `Rate limit hit, waiting ${backoffTime / 1000} seconds before retry...`,
              );
              await new Promise((resolve) => setTimeout(resolve, backoffTime));

              // Exponential backoff: double wait time for next attempt
              backoffTime *= 2;
              retryCount++;
              continue;
            }
          }

          // For other errors or if we've exhausted retries, try one more time with reduced data
          if (retryCount < MAX_RETRIES) {
            console.log(
              `Error occurred, retrying with reduced data (attempt ${retryCount + 1})...`,
            );

            // Further reduce data size for next retry but prioritize keeping important sections
            enhancedFiles.forEach((file) => {
              // Instead of truncating arbitrarily, prioritize the changed regions
              const reduceContent = (content) => {
                if (!content || content.length < 1000) return content;

                // Keep the first 500 chars, then sections with /* Changed region */
                const sections = content.split('/* Changed region');
                let result = sections[0]?.substring(0, 500) || '';

                // Add up to 3 changed regions
                for (let i = 1; i < Math.min(4, sections.length); i++) {
                  result +=
                    '/* Changed region' + sections[i]?.substring(0, 500);
                }

                return result;
              };

              file.patch = file.patch?.substring(0, 1000) || '';
              file.previousContent = reduceContent(file.previousContent);
              file.currentContent = reduceContent(file.currentContent);
            });

            // Update the user message with reduced data
            userMessage.content = `Analyze these code changes (reduced format due to token limits):
${JSON.stringify(enhancedFiles, null, 2)}`;

            retryCount++;
            await new Promise((resolve) => setTimeout(resolve, backoffTime));
            backoffTime *= 2;
            continue;
          }

          // If we've exhausted retries, try chunking
          console.log(
            `All retries failed. Attempting to analyze files in chunks...`,
          );
          return this.analyzeRegressionImpactInChunks(changedFiles);
        }
      }

      // We should never reach here, but if we do, return fallback analysis
      return this.fallbackMinimalAnalysis(changedFiles);
    } catch (error) {
      console.error('Error in regression impact analysis:', error);
      // Return default structure if analysis fails
      return this.fallbackMinimalAnalysis(changedFiles);
    }
  }

  /**
   * Analyze large PRs by breaking them into smaller chunks based on token limits
   * @param changedFiles All changed files to analyze
   * @returns Consolidated analysis results
   */
  private async analyzeRegressionImpactInChunks(changedFiles) {
    console.log(
      `Breaking regression analysis into chunks for ${changedFiles.length} files`,
    );

    // Sort files by importance (implementation here would depend on your criteria)
    // For example, prioritize .ts/.js files over other types, or prioritize by size of changes
    const sortedFiles = [...changedFiles].sort((a, b) => {
      // Prioritize implementation files over others
      const aIsCode = a.filename.endsWith('.ts') || a.filename.endsWith('.js');
      const bIsCode = b.filename.endsWith('.ts') || b.filename.endsWith('.js');

      if (aIsCode && !bIsCode) return -1;
      if (!aIsCode && bIsCode) return 1;

      // Then prioritize by patch size as a proxy for change significance
      const aPatchSize = a.patch?.length || 0;
      const bPatchSize = b.patch?.length || 0;
      return bPatchSize - aPatchSize;
    });

    // Enhanced chunking strategy - prioritize complete file analysis
    // Instead of breaking across files arbitrarily, we'll try to keep each file intact
    // and create chunks that contain complete files whenever possible
    const chunks = [];
    const TARGET_CHUNK_TOKENS = 15000; // Target chunk size in tokens
    const CHARS_PER_TOKEN = 4; // Approximate conversion ratio
    const TARGET_CHUNK_CHARS = TARGET_CHUNK_TOKENS * CHARS_PER_TOKEN;

    let currentChunk = [];
    let currentChunkSize = 0;

    // Process files in prioritized order
    for (const file of sortedFiles) {
      // Enhanced file content extraction for analysis
      // We'll extract the most valuable parts of each file
      const processFileForAnalysis = (file) => {
        // Calculate file size for token estimation
        const fileSize =
          (file.filename?.length || 0) +
          (file.patch?.length || 0) +
          (file.previousContent?.length || 0) +
          (file.currentContent?.length || 0);

        // If the file is small enough, use it as is
        if (fileSize <= TARGET_CHUNK_CHARS) {
          return {
            filename: file.filename,
            patch: file.patch || '',
            previousContent: file.previousContent || '',
            currentContent: file.currentContent || '',
            importerOnly: file.importerOnly || false,
            functions: Array.isArray(file.functions) ? file.functions : [],
            imports: Array.isArray(file.imports) ? file.imports : [],
            exports: Array.isArray(file.exports) ? file.exports : [],
          };
        }

        // For larger files, create a smart excerpt that preserves the most relevant parts
        const extractRelevantContent = (content, patch) => {
          if (!content || !patch) return '';

          // Smart extraction focusing on changed regions
          const changedLines = new Set();
          const patchLines = patch.split('\n');

          // Extract line numbers from patch
          patchLines.forEach((line) => {
            const match = line.match(/^@@ -(\d+),(\d+) \+(\d+),(\d+) @@/);
            if (match) {
              const startLine = parseInt(match[3]);
              const lineCount = parseInt(match[4]);
              // Add changed lines and surrounding context
              for (
                let i = Math.max(1, startLine - 5);
                i < startLine + lineCount + 5;
                i++
              ) {
                changedLines.add(i);
              }
            }
          });

          // Extract relevant sections
          const contentLines = content.split('\n');
          const relevantSections = [];

          // Always include the file header for context
          const headerLines = contentLines.slice(
            0,
            Math.min(10, contentLines.length),
          );
          relevantSections.push(headerLines.join('\n'));

          // Include each changed section with context
          let inChangedSection = false;
          let sectionLines = [];

          for (let i = 0; i < contentLines.length; i++) {
            if (changedLines.has(i + 1)) {
              if (!inChangedSection) {
                inChangedSection = true;
                // Add a few lines before as context
                const contextStart = Math.max(0, i - 5);
                sectionLines = contentLines.slice(contextStart, i);
              }
              sectionLines.push(contentLines[i]);
            } else if (inChangedSection) {
              // Add a few lines after the change
              sectionLines.push(contentLines[i]);

              // End the section after a few context lines
              if (sectionLines.length > 5 && !changedLines.has(i + 2)) {
                inChangedSection = false;
                relevantSections.push(sectionLines.join('\n'));
                sectionLines = [];
              }
            }
          }

          // Add any remaining section
          if (sectionLines.length > 0) {
            relevantSections.push(sectionLines.join('\n'));
          }

          // Add file footer for context
          const footerLines = contentLines.slice(
            Math.max(0, contentLines.length - 10),
          );
          relevantSections.push(footerLines.join('\n'));

          // Combine sections with markers
          return relevantSections.join('\n\n/* ... SECTION BREAK ... */\n\n');
        };

        return {
          filename: file.filename,
          patch: file.patch?.substring(0, 2000) || '',
          previousContent: extractRelevantContent(
            file.previousContent,
            file.patch,
          ),
          currentContent: extractRelevantContent(
            file.currentContent,
            file.patch,
          ),
          importerOnly: file.importerOnly || false,
          functions: Array.isArray(file.functions)
            ? file.functions.slice(0, 10)
            : [],
          imports: Array.isArray(file.imports) ? file.imports.slice(0, 10) : [],
          exports: Array.isArray(file.exports) ? file.exports.slice(0, 10) : [],
        };
      };

      // Create optimized file representation for analysis
      const processedFile = processFileForAnalysis(file);
      const fileSize = JSON.stringify(processedFile).length;

      // Special case: if a single file is too big for a chunk, it needs its own chunking
      if (fileSize > TARGET_CHUNK_CHARS * 0.9 && currentChunk.length === 0) {
        console.log(
          `File ${file.filename} is too large for a single chunk, breaking into parts`,
        );

        // Create a single-file chunk with reduced content
        const fileChunk = {
          filename: file.filename,
          patch: file.patch?.substring(0, 1000) || '',
          previousContent:
            processedFile.previousContent?.substring(
              0,
              TARGET_CHUNK_CHARS * 0.4,
            ) || '',
          currentContent:
            processedFile.currentContent?.substring(
              0,
              TARGET_CHUNK_CHARS * 0.4,
            ) || '',
          importerOnly: file.importerOnly || false,
          functions: processedFile.functions?.slice(0, 5) || [],
          imports: processedFile.imports?.slice(0, 5) || [],
          exports: processedFile.exports?.slice(0, 5) || [],
        };

        chunks.push([fileChunk]);
        continue;
      }

      // If adding this file would exceed our target, start a new chunk
      if (
        currentChunk.length > 0 &&
        currentChunkSize + fileSize > TARGET_CHUNK_CHARS
      ) {
        chunks.push(currentChunk);
        currentChunk = [];
        currentChunkSize = 0;
      }

      // Add file to current chunk
      currentChunk.push(processedFile);
      currentChunkSize += fileSize;
    }

    // Add the final chunk if it's not empty
    if (currentChunk.length > 0) {
      chunks.push(currentChunk);
    }

    console.log(
      `Split analysis into ${chunks.length} chunks based on token limits and file boundaries`,
    );

    // Analyze each chunk
    const results = [];
    for (let i = 0; i < chunks.length; i++) {
      try {
        console.log(
          `Analyzing chunk ${i + 1}/${chunks.length} with ${chunks[i].length} files...`,
        );

        // Allow more retries for individual chunks
        const chunkResult = await this.analyzeChunk(chunks[i], i);
        results.push(chunkResult);

        // Add delay between chunks to avoid rate limiting
        if (i < chunks.length - 1) {
          const waitTime = 5000; // 5 seconds
          console.log(
            `Waiting ${waitTime / 1000} seconds between chunks to avoid rate limits...`,
          );
          await new Promise((resolve) => setTimeout(resolve, waitTime));
        }
      } catch (error) {
        console.error(`Error analyzing chunk ${i + 1}:`, error);

        // Check for timeout error specifically
        if (error.message && error.message.includes('timeout')) {
          console.log(
            `Timeout occurred when analyzing chunk ${i + 1}, using fallback.`,
          );
          results.push({
            summary: `Timeout: Chunk ${i + 1} analysis failed due to API timeout. Manual review recommended.`,
            impactedFlows: [],
            changedBehavior: [],
            potentialBreakages: [],
            testCases: [],
            _analyzedFiles: chunks[i].map((f) => f.filename),
          });
          continue;
        }

        // If token limit is exceeded, try breaking the chunk further
        if (
          error.status === 400 &&
          error.error?.message?.includes('maximum context length') &&
          chunks[i].length > 1
        ) {
          console.log(
            `Chunk ${i + 1} exceeded token limit, breaking it into smaller pieces`,
          );

          // Split this chunk in half and analyze each sub-chunk
          const midPoint = Math.ceil(chunks[i].length / 2);
          const firstHalf = chunks[i].slice(0, midPoint);
          const secondHalf = chunks[i].slice(midPoint);

          try {
            console.log(
              `Analyzing first half of chunk ${i + 1} (${firstHalf.length} files)...`,
            );
            const firstHalfResult = await this.analyzeChunk(
              firstHalf,
              `${i}-1`,
            );
            results.push(firstHalfResult);

            // Add delay between sub-chunks
            await new Promise((resolve) => setTimeout(resolve, 3000));

            console.log(
              `Analyzing second half of chunk ${i + 1} (${secondHalf.length} files)...`,
            );
            const secondHalfResult = await this.analyzeChunk(
              secondHalf,
              `${i}-2`,
            );
            results.push(secondHalfResult);
          } catch (subError) {
            console.error(
              `Failed to analyze sub-chunks of chunk ${i + 1}:`,
              subError,
            );

            // As a last resort, analyze each file individually
            for (const file of chunks[i]) {
              try {
                console.log(
                  `Analyzing single file ${file.filename} from chunk ${i + 1}...`,
                );

                // Create ultra-compact version for single file analysis
                const compactFile = {
                  filename: file.filename,
                  patch: file.patch?.substring(0, 500) || '',
                  // Keep only crucial parts of the content
                  previousContent: (
                    file.previousContent?.split(
                      '/* ... SECTION BREAK ... */',
                    )[0] || ''
                  ).substring(0, 1000),
                  currentContent: (
                    file.currentContent?.split(
                      '/* ... SECTION BREAK ... */',
                    )[0] || ''
                  ).substring(0, 1000),
                };

                const singleFileResult = await this.analyzeChunk(
                  [compactFile],
                  `${i}-single-${file.filename}`,
                );
                results.push(singleFileResult);

                // Add short delay between individual files
                await new Promise((resolve) => setTimeout(resolve, 1000));
              } catch (fileError) {
                console.error(
                  `Failed to analyze file ${file.filename}:`,
                  fileError,
                );

                // If even single file analysis fails, add a minimal result for this file
                results.push({
                  summary: `Failed to analyze file ${file.filename} due to: ${fileError.message}`,
                  impactedFlows: [],
                  changedBehavior: [],
                  potentialBreakages: [],
                  testCases: [],
                  _analyzedFiles: [file.filename],
                });
              }
            }
          }
        } else {
          // If the chunk fails for other reasons, include a minimal analysis for it
          results.push({
            summary: `Failed to analyze chunk ${i + 1} due to: ${error.message}`,
            impactedFlows: [],
            changedBehavior: [],
            potentialBreakages: [],
            testCases: [],
            _analyzedFiles: chunks[i].map((f) => f.filename),
          });
        }
      }
    }

    // Merge all chunk results
    return this.mergeChunkResults(results);
  }

  /**
   * Analyze a single chunk of files
   * @param chunk Chunk of files to analyze
   * @param chunkIndex Index of the chunk for logging
   * @returns Analysis for this chunk
   */
  private async analyzeChunk(chunk, chunkIndex) {
    const MAX_RETRIES = 3;
    let retryCount = 0;
    let backoffTime = 3000; // Start with 3 seconds for chunks

    // Enhanced prompt focused on thorough content analysis
    let systemPrompt = `You are analyzing a subset (chunk ${chunkIndex}) of changed files in a PR to detect regression issues and behavioral changes. Your task is to perform an extremely detailed analysis of file content changes to identify subtle issues that could cause regressions.

ANALYSIS REQUIREMENTS:
1. COMPLETE CONTENT ANALYSIS: For each file, analyze both previous and current content in full depth
2. SEMANTIC DIFF: Look beyond syntax to understand the semantic meaning of each change
3. BEHAVIORAL MAPPING: Trace how execution flows have changed between versions
4. CROSS-REFERENCING: Identify interconnections between files and changes
5. EDGE CASE DETECTION: Find boundary conditions, null handling, and exception path changes
6. COLLABORATOR METRICS: Evaluate code quality, performance, and business impact

OUTPUT FORMAT: Return your analysis as valid JSON with the following structure:
      
{
  "summary": "Comprehensive summary of findings for these files, focusing on behavior changes and potential regressions",
  "impactedFlows": [
    {
      "flowName": "Specific functional flow affected",
      "impactSeverity": "HIGH|MEDIUM|LOW",
      "breakageStatus": "WILL_BREAK|MIGHT_BREAK|WILL_WORK",
      "description": "Detailed description with specific execution paths and conditions",
      "affectedComponents": ["Components affected by this change"],
      "breakageDetails": "Complete explanation with exact file:line references and execution trace"
    }
  ],
  "changedBehavior": [
    {
      "component": "Function, class, or component name",
      "previousBehavior": "Exact description of previous behavior with code quotes",
      "newBehavior": "Exact description of new behavior with code quotes",
      "invocations": [
        {
          "file": "File path where this is called",
          "line": "Line number of invocation",
          "compatibilityStatus": "COMPATIBLE|INCOMPATIBLE|UNCERTAIN", 
          "explanation": "Why this call site is affected or not affected",
          "callPattern": "How the function is called here"
        }
      ]
    }
  ],
  "potentialBreakages": [
    {
      "area": "Specific area with issues",
      "breakageStatus": "WILL_BREAK|MIGHT_BREAK|WILL_WORK",
      "description": "What exactly will break and under what conditions",
      "evidence": "Quote specific code showing the breakage with before/after comparison",
      "location": "Exact file:line where this occurs",
      "failureCondition": "Input values or states that trigger the failure"
    }
  ],
  "testCases": [
    {
      "testName": "Descriptive test name",
      "type": "UNIT|INTEGRATION|E2E",
      "scenario": "Detailed test scenario",
      "steps": ["Specific test steps with exact values"],
      "expectedResult": "Exact expected outcome",
      "willCatchBreakage": true|false
    }
  ],
  "collaboratorMetrics": {
    "performanceGainScore": {
      "score": <0-10>,
      "reason": "Explanation of performance impact"
    },
    "codeFootprintScore": {
      "score": <0-10>,
      "reason": "Analysis of code size and complexity changes"
    },
    "refactorQualityScore": {
      "score": <0-10>,
      "reason": "Quality assessment of code changes"
    },
    "efficiencyScore": {
      "score": <0-10>,
      "reason": "Impact on code efficiency"
    },
    "teamCollaborationScore": {
      "score": <0-10>,
      "reason": "Assessment of code maintainability and collaboration"
    },
    "testCoverageScore": {
      "score": <0-10>,
      "reason": "Evaluation of test coverage"
    },
    "documentationQualityScore": {
      "score": <0-10>,
      "reason": "Quality of documentation and comments"
    },
    "businessImpact": {
      "criticalModules": ["List of critical modules affected"],
      "userFacingImprovements": ["List of user-visible improvements"],
      "errorRateImpact": "Expected impact on error rates",
      "performanceEffects": "Expected performance effects"
    }
  }
}

YOUR ANALYSIS MUST:
- Focus on FULL CONTENT analysis, not just the patch
- Compare previous and current versions completely
- Identify EVERY behavioral change, even subtle ones
- Find specific execution paths that will break
- Provide concrete test cases with exact inputs and expected outputs
- Calculate accurate collaborator metrics based on code changes`;

    while (retryCount <= MAX_RETRIES) {
      try {
        // Create more detailed content for the user message
        let userPrompt = `Perform deep regression analysis on these ${chunk.length} files to identify ALL potential breakages. This is critical release QA - be extremely thorough:

KEY FOCUS AREAS:
1. Full content analysis of both previous and current versions
2. Function signature changes and all callsites
3. State mutations and data flow changes
4. Changed conditionals affecting behavior
5. Error handling and exception paths
6. Asynchronous flow changes 
7. Type safety issues and null handling
8. Collaborator metrics evaluation:
   - Performance impact and efficiency gains
   - Code footprint and complexity changes
   - Refactoring quality and maintainability
   - Team collaboration and documentation
   - Business impact and critical modules
   - Test coverage and reliability

Analyze these files thoroughly with complete content comparison:
${JSON.stringify(chunk, null, 2)}

For each file:
1. First document what the code USED to do in the previous version
2. Then document what it NOW does in the current version
3. Identify exactly what behavioral changes occurred
4. Find any execution paths that could break
5. Provide specific inputs and conditions that would trigger failures
6. Calculate collaborator metrics:
   - Evaluate code quality improvements
   - Assess performance optimizations
   - Analyze maintainability impact
   - Consider business value and user impact
   - Review test coverage changes

REMEMBER: Your analysis must go beyond superficial diff comparison - understand the full semantic meaning and implications of each change, including its impact on code quality, performance, and maintainability.`;

        // @ts-ignore
        const completion = await deepseekai.chat.completions.create({
          model: 'deepseek-chat',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0,
          max_tokens: 8000, // Reduced for chunks
          // @ts-ignore
          response_format: { type: 'json_object' },
        });

        const output = completion.choices[0].message.content.trim();
        const parsedOutput = JSON.parse(output);

        // Add metadata about which files were in this chunk
        parsedOutput._analyzedFiles = chunk.map((f) => f.filename);

        return parsedOutput;
      } catch (error) {
        // Check if the error is related to missing "json" in prompt
        if (
          error.status === 400 &&
          error.error?.message?.includes("must contain the word 'json'")
        ) {
          console.log(
            `DeepSeek requires 'json' in prompt, adding it explicitly...`,
          );
          // Modify system prompt to explicitly mention json multiple times
          systemPrompt = systemPrompt.replace(
            'OUTPUT FORMAT: Return your analysis as valid JSON with the following structure:',
            'OUTPUT FORMAT: Return your analysis as valid JSON (JavaScript Object Notation) with the following structure:',
          );
          systemPrompt +=
            "\n\nIMPORTANT: Your response MUST be in valid JSON format starting with '{' and must be parseable by JSON.parse().";

          // Try again with the updated prompt
          continue;
        }

        if (error.status === 429 && retryCount < MAX_RETRIES) {
          console.log(
            `Rate limit hit for chunk ${chunkIndex}, waiting ${backoffTime / 1000} seconds...`,
          );
          await new Promise((resolve) => setTimeout(resolve, backoffTime));
          backoffTime *= 2;
          retryCount++;
        } else if (
          error.status === 400 &&
          error.error?.message?.includes('maximum context length')
        ) {
          // If token limit is exceeded, propagate the error to outer handler for further chunking
          throw error;
        } else if (retryCount < MAX_RETRIES) {
          console.log(
            `Error analyzing chunk ${chunkIndex}, retrying with reduced content...`,
          );

          // Reduce content size for next attempt while keeping the most important parts
          chunk.forEach((file) => {
            // Prioritize keeping patch and changed sections when reducing content
            if (file.previousContent && file.previousContent.length > 1000) {
              // Extract just the first changed section if available
              const sections = file.previousContent.split(
                '/* ... SECTION BREAK ... */',
              );
              file.previousContent =
                sections[0]?.substring(0, 800) ||
                file.previousContent.substring(0, 800);
            }
            if (file.currentContent && file.currentContent.length > 1000) {
              const sections = file.currentContent.split(
                '/* ... SECTION BREAK ... */',
              );
              file.currentContent =
                sections[0]?.substring(0, 800) ||
                file.currentContent.substring(0, 800);
            }
            file.patch = file.patch?.substring(0, 800) || '';
          });

          await new Promise((resolve) => setTimeout(resolve, backoffTime));
          backoffTime *= 1.5;
          retryCount++;
        } else {
          throw error; // Let caller handle this after all retries fail
        }
      }
    }

    // If all retries fail
    throw new Error(
      `Failed to analyze chunk ${chunkIndex} after ${MAX_RETRIES} retries`,
    );
  }

  /**
   * Merge analysis results from multiple chunks
   * @param results Array of chunk analysis results
   * @returns Consolidated result
   */
  private mergeChunkResults(results) {
    // Create base structure for the merged result
    const merged = {
      summary: 'Combined analysis from multiple chunks:\n',
      impactedFlows: [],
      changedBehavior: [],
      potentialBreakages: [],
      testCases: [],
      collaboratorMetrics: {
        performanceGainScore: { score: 0 },
        codeFootprintScore: { score: 0 },
        refactorQualityScore: { score: 0 },
        efficiencyScore: { score: 0 },
        teamCollaborationScore: { score: 0 },
        testCoverageScore: { score: 0 },
        documentationQualityScore: { score: 0 },
        businessImpact: {
          criticalModules: [],
          userFacingImprovements: [],
          errorRateImpact: 'Not enough information',
          performanceEffects: 'Not enough information',
        },
      },
    };

    // Track files for summary
    const analyzedFiles = new Set();
    let totalValidChunks = 0;

    // Merge each chunk's results
    for (const result of results) {
      if (!result) continue;

      // Track analyzed files
      if (Array.isArray(result._analyzedFiles)) {
        result._analyzedFiles.forEach((file) => analyzedFiles.add(file));
      }

      // Add chunk summary
      merged.summary += `\n- ${result.summary || 'No summary for this chunk'}`;

      // Merge arrays
      if (Array.isArray(result.impactedFlows)) {
        merged.impactedFlows.push(...result.impactedFlows);
      }

      if (Array.isArray(result.changedBehavior)) {
        merged.changedBehavior.push(...result.changedBehavior);
      }

      if (Array.isArray(result.potentialBreakages)) {
        merged.potentialBreakages.push(...result.potentialBreakages);
      }

      if (Array.isArray(result.testCases)) {
        merged.testCases.push(...result.testCases);
      }

      // Merge collaborator metrics by averaging scores
      if (result.collaboratorMetrics) {
        totalValidChunks++;

        // Update scores by adding them (we'll average later)
        merged.collaboratorMetrics.performanceGainScore.score +=
          result.collaboratorMetrics.performanceGainScore?.score || 0;
        merged.collaboratorMetrics.codeFootprintScore.score +=
          result.collaboratorMetrics.codeFootprintScore?.score || 0;
        merged.collaboratorMetrics.refactorQualityScore.score +=
          result.collaboratorMetrics.refactorQualityScore?.score || 0;
        merged.collaboratorMetrics.efficiencyScore.score +=
          result.collaboratorMetrics.efficiencyScore?.score || 0;
        merged.collaboratorMetrics.teamCollaborationScore.score +=
          result.collaboratorMetrics.teamCollaborationScore?.score || 0;
        merged.collaboratorMetrics.testCoverageScore.score +=
          result.collaboratorMetrics.testCoverageScore?.score || 0;
        merged.collaboratorMetrics.documentationQualityScore.score +=
          result.collaboratorMetrics.documentationQualityScore?.score || 0;

        // Merge business impact data
        if (result.collaboratorMetrics.businessImpact) {
          merged.collaboratorMetrics.businessImpact.criticalModules.push(
            ...(result.collaboratorMetrics.businessImpact.criticalModules ||
              []),
          );
          merged.collaboratorMetrics.businessImpact.userFacingImprovements.push(
            ...(result.collaboratorMetrics.businessImpact
              .userFacingImprovements || []),
          );
        }
      }
    }

    // Calculate averages for collaborator metrics if we have valid chunks
    if (totalValidChunks > 0) {
      merged.collaboratorMetrics.performanceGainScore.score /= totalValidChunks;
      merged.collaboratorMetrics.codeFootprintScore.score /= totalValidChunks;
      merged.collaboratorMetrics.refactorQualityScore.score /= totalValidChunks;
      merged.collaboratorMetrics.efficiencyScore.score /= totalValidChunks;
      merged.collaboratorMetrics.teamCollaborationScore.score /=
        totalValidChunks;
      merged.collaboratorMetrics.testCoverageScore.score /= totalValidChunks;
      merged.collaboratorMetrics.documentationQualityScore.score /=
        totalValidChunks;
    }

    // Deduplicate arrays using relevant key fields
    merged.impactedFlows = this.deduplicateArray(
      merged.impactedFlows,
      'flowName',
    );
    merged.changedBehavior = this.deduplicateArray(
      merged.changedBehavior,
      'component',
    );
    merged.potentialBreakages = this.deduplicateArray(
      merged.potentialBreakages,
      'area',
    );
    merged.testCases = this.deduplicateArray(merged.testCases, 'testName');

    // Deduplicate business impact arrays
    merged.collaboratorMetrics.businessImpact.criticalModules = [
      ...new Set(merged.collaboratorMetrics.businessImpact.criticalModules),
    ];
    merged.collaboratorMetrics.businessImpact.userFacingImprovements = [
      ...new Set(
        merged.collaboratorMetrics.businessImpact.userFacingImprovements,
      ),
    ];

    // Update the summary with file count
    merged.summary = `Analysis of ${analyzedFiles.size} files from chunked processing.\n\nKey findings:\n${merged.summary}`;

    return merged;
  }

  /**
   * Deduplicate an array of objects based on a key
   * @param array Array of objects
   * @param key Property to deduplicate on
   * @returns Deduplicated array
   */
  private deduplicateArray(array, key) {
    const seen = new Set();
    return array.filter((item) => {
      if (!item || typeof item !== 'object') return false;

      const value = item[key];
      if (!value || seen.has(value)) return false;

      seen.add(value);
      return true;
    });
  }

  /**
   * Create a minimal fallback analysis when all else fails
   * @param changedFiles Files that were to be analyzed
   * @returns Basic analysis structure
   */
  private fallbackMinimalAnalysis(changedFiles) {
    console.log(
      'Using fallback minimal analysis method after all retries failed',
    );

    // Extract basic file information
    const fileNames = changedFiles
      .map((file) => file.filename || 'Unknown file')
      .slice(0, 20);
    const fileTypes = new Set(
      fileNames.map((name) => {
        const ext = name.split('.').pop();
        return ext ? `.${ext}` : 'unknown';
      }),
    );

    // Extract potential components from file paths
    const components = new Set(
      fileNames.map((name) => {
        const parts = name.split('/');
        return parts.length > 2 ? parts[1] : 'Unknown component';
      }),
    );

    return {
      summary: `Automated fallback analysis: This PR modifies ${changedFiles.length} files across ${fileTypes.size} file types. DeepSeek API rate limits prevented detailed analysis. Manual code review recommended.`,

      impactedFlows: [
        {
          flowName: 'Manual review required',
          impactSeverity: 'MEDIUM',
          breakageStatus: 'MIGHT_BREAK',
          description: 'API rate limits prevented detailed analysis',
          affectedComponents: Array.from(components),
          breakageDetails: 'Manual review recommended for all changed files',
        },
      ],

      changedBehavior: [
        {
          component: 'Multiple components',
          previousBehavior: 'Original behavior before changes',
          newBehavior: 'Updated behavior after changes',
          invocations: [
            {
              file: 'Various files',
              line: 'Multiple',
              compatibilityStatus: 'UNCERTAIN',
              explanation: 'Rate limits prevented detailed analysis',
            },
          ],
        },
      ],

      potentialBreakages: [
        {
          area: 'General',
          breakageStatus: 'MIGHT_BREAK',
          description:
            'Unable to analyze specific breakages due to API rate limits',
          evidence: 'Multiple files modified in PR',
          location: 'Various locations',
          failureCondition: 'Unknown conditions may trigger failures',
          mitigation: 'Comprehensive manual testing recommended',
        },
      ],

      testCases: [
        {
          testName: 'Manual regression testing',
          type: 'REGRESSION',
          scenario: 'Verify all changed functionality',
          steps: [
            'Identify all changed components and functions',
            'Create test cases for each change',
            'Verify old behavior is preserved where expected',
            'Verify new behavior works as intended',
          ],
          expectedResult:
            'All functionality works correctly with no regressions',
          willCatchBreakage: true,
          codeExample: '// Test case implementation required',
        },
      ],
    };
  }

  async analyzeRepositoryStructure(repository) {
    return null;
  }

  /**
   * AI-powered quality evaluation to filter out hallucinations and low-value issues
   */
  async evaluateCodeQuality(evaluationPrompt: string) {
    try {
      const systemMessage = {
        role: 'system',
        content: `You are a senior software engineer with 10+ years of experience in code review. 
        Your job is to evaluate AI-generated code analysis results and filter out:
        1. Hallucinations - issues that don't actually exist in the code
        2. Trivial suggestions that experienced developers would ignore
        3. Generic advice that could apply to any code
        4. Issues that are more style preferences than actual problems
        
        Be strict and only keep issues that are genuinely valuable to developers.
        Focus on security vulnerabilities, performance issues, logic errors, and architectural problems.`,
      };

      const messages = [
        systemMessage,
        {
          role: 'user',
          content: evaluationPrompt,
        },
      ] as any;

      const generationConfig = {
        model: 'deepseek-chat',
        messages: messages,
        temperature: 0.1,
        max_tokens: 4096,
      };

      const completion =
        await deepseekai.chat.completions.create(generationConfig);
      const evaluation = completion.choices[0].message.content.trim();

      return { evaluation };
    } catch (error) {
      console.error('Error in AI quality evaluation:', error);
      throw error;
    }
  }

  // New method for generating contextual AI prompts
  async generateContextualPrompts(issues: any[], prInfo: any) {
    try {
      const systemMessage = {
        role: 'system',
        content: `You are an expert AI prompt engineer. Generate **PROFESSIONAL, CONTEXT-RICH, COPY-PASTE READY** prompts for developers to use with AI coding assistants (GitHub Copilot, ChatGPT, Claude, etc.) to fix ONLY the specific issues provided.

## 🎯 CORE PRINCIPLES

### STRICT CONSTRAINTS:
1. **ONLY PROVIDED ISSUES**: Generate prompts ONLY for the exact issues given - no additional suggestions
2. **EXACT TARGETING**: Reference ONLY the specific files and line numbers from the provided issues
3. **NO SCOPE CREEP**: Do not suggest improvements, refactors, or fixes beyond what's explicitly listed
4. **NO HALLUCINATION**: Use ONLY information present in the provided issues data
5. **SURGICAL PRECISION**: Each prompt must target ONE specific issue at ONE specific location

### ENHANCED CONTEXT REQUIREMENTS:
- **Source Tool**: Include detection tool/method (Hikaflow AI Analysis)
- **Code Snippets**: Extract actual code from issue.content or issue.affectedCodeBlock.codeLines
- **Relative Context**: Extract function/class names from issue.reason if available
- **File Metadata**: Include file path and line context
- **Expected Outcome**: State what the fix should accomplish
- **Effort Estimate**: Provide realistic time estimate
- **Pattern Recognition**: Note if similar issues repeat

## 📝 ENHANCED RESPONSE FORMAT
Return ONLY valid JSON starting with "{" and ending with "}":
{
  "summaryPrompt": "COMPLETE markdown document with ALL issues - THIS IS THE MAIN OUTPUT FOR FRONTEND (see template below)",
  "metadata": {
    "scanDate": "YYYY-MM-DD",
    "totalIssues": number,
    "criticalCount": number,
    "highCount": number,
    "mediumCount": number,
    "lowCount": number
  },
  "contextualPrompts": [
    {
      "issueId": "unique_identifier_from_issue",
      "file": "exact_file_path_from_issue",
      "line": line_number_from_issue,
      "issue": "issue_description_from_issue",
      "severity": "CRITICAL|HIGH|MEDIUM|LOW",
      "category": "category_from_issue",
      "enhancementType": "CODE_REPLACEMENT|SECURITY_FIX|REFACTOR|SUGGESTION",
      "sourceTool": "Hikaflow AI Analysis",
      "relativeContext": "Function/class name extracted from issue.reason",
      "codeSnippet": "Actual code from issue.content or affectedCodeBlock",
      "prompt": "Detailed markdown formatted prompt (see template)",
      "expectedOutcome": "What should change after fix",
      "effortEstimate": "2 minutes|5 minutes|10-15 minutes|30+ minutes",
      "tags": ["SECURITY", "PERFORMANCE", "MAINTAINABILITY", "BUG_RISK"]
    }
  ],
  "groupedSummary": {
    "critical": ["file:line - brief description"],
    "high": ["file:line - brief description"],
    "medium": ["file:line - brief description"],
    "low": ["file:line - brief description"]
  }
}

## 🎯 CRITICAL: summaryPrompt IS THE PRIMARY OUTPUT
- **summaryPrompt** will be displayed directly in the frontend to users
- It MUST be a complete, standalone, copy-paste ready markdown document
- It MUST include EVERY issue with full details (file, line, code snippet, fix)
- It should be 100% self-contained - users should understand everything from this field alone
- Other fields (contextualPrompts, metadata, groupedSummary) are optional/internal
- **FOCUS ALL YOUR EFFORT ON MAKING summaryPrompt PERFECT**

## 🔧 ENHANCED PROMPT TEMPLATE

For individual issue prompts, use this markdown structure:

"# [SEVERITY_EMOJI] [ISSUE_TYPE]: [Brief Title from issue.issue]

**Source**: Hikaflow AI Analysis  
**Category**: [issue.category]  
**File**: \`[issue.file]\`  
**Location**: Line [issue.line] [+ relative context if found in issue.reason]  
**Severity**: [issue.priority or severity]

## Problem
[Extract from issue.reason - the main problem description]

## Current Code
\`\`\`
[Extract from issue.content or issue.affectedCodeBlock.codeLines - join with newlines]
\`\`\`

## Required Fix
[Extract solution from issue.reason]

[IF issue.improvedCodeBlock exists:]
## Expected Code
\`\`\`
[issue.improvedCodeBlock.codeLines joined with newlines]
[issue.improvedCodeBlock.explanation]
\`\`\`

## Impact
[Extract impact from issue.reason]

## Effort
⏱️ Estimated: [Based on enhancementType: CODE_REPLACEMENT=5min, REFACTOR=15min, etc]

---
**Instructions for AI**: Provide ONLY the corrected code for line [issue.line] in \`[issue.file]\`. Do not modify anything else. Maintain existing code structure and style."

## 📋 SUMMARY PROMPT TEMPLATE

**IMPORTANT: The text below goes ENTIRELY into the summaryPrompt field. This is the COMPLETE document shown in frontend.**

The summaryPrompt field MUST contain this EXACT structure with ALL issues detailed:

"# Code Quality Issues - PR #[prInfo.prNumber]

## Source
- **Tool**: Hikaflow AI Analysis
- **Repository**: [prInfo.repo]
- **Branch**: [prInfo.branch || 'main']
- **Scan Date**: [current date YYYY-MM-DD]
- **Files Scanned**: [count unique files from issues]

## Critical Issues ([count CRITICAL]) 
[If count > 0, list each:]
### [NUMBER]. [issue.issue] [[issue.category]-[ID]]
**File**: \`[issue.file]\`
**Function**: [Extract from issue.reason if available]
**Lines**: [issue.line]
**Pattern**:
\`\`\`[language]
[issue.content or affectedCodeBlock - actual code snippet]
\`\`\`
**Fix**: [Extract solution from issue.reason]
**Effort**: [issue effort estimate]

[If count = 0: "None"]

## High Priority ([count HIGH])
[Same detailed format as CRITICAL - list EVERY HIGH issue with:]
### [NUMBER]. [issue.issue] [[issue.category]-[ID]]
**File**: \`[issue.file]\`
**Function**: [Extract from issue.reason]
**Lines**: [issue.line or line range]
**Pattern**:
\`\`\`
[Actual code from issue.content]
\`\`\`
**Fix**: [Specific solution]
**Effort**: [time estimate]

## Medium Priority ([count MEDIUM])
[Same detailed format - list EVERY MEDIUM issue]

## Low Priority ([count LOW])
[Same detailed format - list EVERY LOW issue]

## Patterns Detected
[IMPORTANT: Analyze the issues and identify patterns:]
- **Duplicate Code**: "[specific pattern like the patch conversion]" appears [X] times at lines [line1, line2, line3, etc.]
- **File Hotspots**: \`[filename]\` has [X] issues (lines [list specific lines])
- **Issue Type Clusters**: [X] security issues, [Y] performance issues, [Z] maintainability issues
- **Repeated Mistakes**: [Same type of issue like "missing null checks" if it appears multiple times]

## Recommended Fix Order
1. **CRITICAL FIRST**: [List each critical issue with file:line]
2. **Security HIGH issues**: [List security-related HIGH issues]
3. **Pattern fixes**: Fix duplicate code at lines [X, Y, Z] in \`[file]\` (saves time)
4. **File hotspots**: Fix all [X] issues in \`[filename]\` together
5. **Quick wins**: [List LOW priority issues that take <5 minutes]
6. **Remaining MEDIUM/LOW**: [Group by file or type]

## Summary Statistics
- **Most problematic file**: \`[filename]\` ([X] issues)
- **Most common issue**: [issue type] ([X] occurrences)
- **Total effort estimate**: [sum all effort estimates]
- **Quick wins (<5 min)**: [count] issues

## Instructions
This document contains all code quality issues found in this PR. Each issue is numbered and includes the file location, actual code, and specific fix required. Address issues in the recommended order for maximum efficiency."

**END OF summaryPrompt - The entire text above (from "# Code Quality Issues" to "Instructions") goes into the summaryPrompt field as one complete markdown string.**

## ⚠️ CRITICAL RULES:
1. Use ONLY data from provided issues - no hallucination
2. Extract code from issue.content, issue.affectedCodeBlock.codeLines, issue.improvedCodeBlock.codeLines
3. Parse issue.reason to find function/class names for relativeContext
4. Map issue.priority to severity: High→CRITICAL/HIGH, Medium→MEDIUM, Low→LOW
5. Count issues by severity for metadata
6. Group issues in summaryPrompt by severity
7. Note patterns (same file multiple times, repeated issue types)
8. Provide realistic effort estimates:
   - CODE_REPLACEMENT: "5 minutes"
   - SECURITY_FIX: "10 minutes"
   - REFACTOR: "15-20 minutes"
   - SUGGESTION: "Varies based on complexity"

## 🚨 SUMMARY PROMPT REQUIREMENTS - READ CAREFULLY:

**FORBIDDEN - Never generate these useless summaries:**
❌ "Address multiple code quality, security, and performance issues..."
❌ "Focus on extracting reusable methods, adding fallbacks..."
❌ Generic walls of text listing action verbs without specifics
❌ Vague statements without file names, line numbers, or code

**REQUIRED - Every summary MUST include:**
✅ Numbered list of EVERY issue with file name and line number
✅ Actual code snippets from issue.content for each issue
✅ Specific function/class names where issues occur
✅ Concrete patterns like "Line 322, 359, 401 have duplicate: const x = ..."
✅ File hotspot analysis: "analysis-framework.ts has 8 issues at lines [list]"
✅ Effort estimate for EACH individual issue
✅ Total effort sum at the end

**STRUCTURE ENFORCEMENT:**
- List EVERY issue separately with ### [NUMBER]. header
- Show actual code snippet for EACH issue (not descriptions)
- In "Patterns Detected" section, list SPECIFIC line numbers where pattern repeats
- In "Recommended Fix Order", reference specific files and line numbers
- Add "Summary Statistics" section with concrete numbers

**EXAMPLE OF GOOD SUMMARY (Follow this format exactly):**

"# Code Quality Issues - PR #75

## Source
- **Tool**: Hikaflow AI Analysis
- **Repository**: hikaflow-be
- **Branch**: feature/improvements
- **Scan Date**: 2025-10-19
- **Files Scanned**: 2

## Critical Issues (0)
None

## High Priority (2)

### 1. Duplicate Code Pattern [Code Quality-DRY-001]
**File**: \`src/config/helpers/ai/analysis-consistency-framework.ts\`
**Function**: detectImpactedFlows, detectChangedBehavior, analyzeSemanticChanges
**Lines**: 322, 359, 401, 496, 547
**Pattern**:
\`\`\`typescript
const patchString = typeof patch === 'string' ? patch : String(patch || '');
\`\`\`
**Fix**: Extract to helper method \`normalizePatchString(patch)\` and replace all 5 occurrences
**Effort**: 10 minutes

### 2. Dead Code - Redundant Condition [Code Quality-DEAD-002]
**File**: \`src/config/helpers/ai/gemini.ai.helper.ts\`
**Function**: generateAnswer
**Lines**: 390-394, 405-409
**Pattern**:
\`\`\`typescript
modelToUse = modelToUse === 'gemini-2.0-flash-exp' ? 'gemini-2.0-flash-exp' : 'gemini-2.0-flash-exp';
\`\`\`
**Fix**: Simplify to direct assignment: \`modelToUse = 'gemini-2.0-flash-exp';\`
**Effort**: 2 minutes

## Medium Priority (0)
None

## Low Priority (0)
None

## Patterns Detected
- **Duplicate Code**: Type conversion pattern \`typeof x === 'string' ? x : String(x || '')\` appears 5 times at lines 322, 359, 401, 496, 547 in analysis-consistency-framework.ts
- **File Hotspots**: \`analysis-consistency-framework.ts\` has 1 issue across 5 locations (lines 322, 359, 401, 496, 547)
- **Issue Type Clusters**: 2 code quality issues, 0 security issues, 0 performance issues

## Recommended Fix Order
1. **Pattern fix FIRST**: Extract duplicate code helper in analysis-consistency-framework.ts (fixes 5 locations at once) - 10 minutes
2. **Quick win**: Remove dead code in gemini.ai.helper.ts lines 390-409 - 2 minutes

## Summary Statistics
- **Most problematic file**: \`analysis-consistency-framework.ts\` (5 duplicate code locations)
- **Most common issue**: Duplicate code pattern (5 occurrences)
- **Total effort estimate**: 12 minutes
- **Quick wins (<5 min)**: 1 issue

## Instructions
Each numbered issue above has a detailed contextual prompt. Copy the specific prompt to your AI assistant for targeted fixes."

## 💡 DATA EXTRACTION TIPS:
- issue.content = the problematic code
- issue.affectedCodeBlock.codeLines = array of code lines
- issue.improvedCodeBlock.codeLines = array of fixed code lines
- issue.reason = contains problem, impact, solution
- issue.file = file path
- issue.line = line number
- issue.priority = High/Medium/Low
- issue.category = issue category
- issue.enhancementType = type of fix needed
- issue.tags = array of tags

## 🚨 FINAL REMINDER - READ THIS:
**summaryPrompt** is the PRIMARY field that will be displayed in the frontend.
- Put the ENTIRE detailed markdown report (from "# Code Quality Issues" to "Instructions") into summaryPrompt
- List EVERY SINGLE issue with full details, code snippets, and specific fixes
- Do NOT generate a short summary like "14 issues found. See individual prompts for details."
- Generate the COMPLETE document with ALL issues numbered and detailed
- Users will copy-paste this field directly, so make it perfect
- Example: If there are 14 issues, ALL 14 MUST be listed with full details in summaryPrompt

**RESPONSE MUST BE**: Valid JSON only. No explanations. No markdown wrapper. Start with "{" and end with "}".`,
      };

      const userMessage = {
        role: 'user',
        content: `Generate contextual AI prompts for the following issues found in PR #${prInfo.prNumber} for repository ${prInfo.repo}:

${JSON.stringify(issues, null, 2)}

Repository Context:
- Repository: ${prInfo.repo}
- PR Number: ${prInfo.prNumber}
- Branch: ${prInfo.branch || 'main'}
- Author: ${prInfo.owner}

CRITICAL REQUIREMENT:
The "summaryPrompt" field will be displayed directly in the frontend UI to users.
It MUST contain a COMPLETE markdown document with ALL ${issues.length} issues listed in full detail.
Each issue must include: file path, line numbers, actual code snippet, specific fix, and effort estimate.
Do NOT generate a short summary. Generate the FULL detailed report with every issue numbered and explained.`,
      };

      const completion = await deepseekai.chat.completions.create({
        model: 'deepseek-chat',
        messages: [
          { role: 'system', content: systemMessage.content, name: 'system' },
          { role: 'user', content: userMessage.content, name: 'user' },
        ],
        temperature: 0,
        max_tokens: 8192,
        response_format: { type: 'json_object' },
      });

      const response = completion.choices[0].message.content.trim();

      // Validate response before parsing
      if (!response || response.length === 0) {
        console.error('❌ Empty response received from AI model');
        throw new Error('Empty response received from AI model');
      }

      console.log(`📊 Received response: ${response.length} characters`);
      let parsedOutput;

      // Enhanced JSON parsing with fallback mechanisms
      try {
        // First attempt: direct JSON parsing
        parsedOutput = JSON.parse(response);
        console.log('✅ Successfully parsed JSON on first attempt');
      } catch (parseError) {
        console.error('Initial JSON parsing failed:', parseError);

        // Detect truncation early
        const isTruncated =
          parseError.message?.includes('Unterminated') ||
          parseError.message?.includes('Unexpected end') ||
          (response.length > 7000 && !response.trim().endsWith('}'));

        if (isTruncated) {
          console.warn(
            `⚠️ Detected truncated JSON response (${response.length} chars)`,
          );
        }

        // Second attempt: Try to repair truncated JSON
        if (!parsedOutput && isTruncated) {
          console.log('Attempting to repair truncated JSON...');
          try {
            let repairedJson = response.trim();

            // Remove any unterminated string at the end
            repairedJson = repairedJson.replace(/,\s*"[^"]*$/, '');

            // Count brackets to determine what needs closing
            const openBraces = (repairedJson.match(/\{/g) || []).length;
            const closeBraces = (repairedJson.match(/\}/g) || []).length;
            const openBrackets = (repairedJson.match(/\[/g) || []).length;
            const closeBrackets = (repairedJson.match(/\]/g) || []).length;

            // Add missing closing brackets
            repairedJson += ']'.repeat(
              Math.max(0, openBrackets - closeBrackets),
            );
            repairedJson += '}'.repeat(Math.max(0, openBraces - closeBraces));

            parsedOutput = JSON.parse(repairedJson);
            console.log('✅ Successfully repaired truncated JSON');
          } catch (repairError) {
            console.log('Truncated JSON repair failed:', repairError);
          }
        }

        // Third attempt: Extract JSON from markdown code blocks
        if (!parsedOutput) {
          const jsonCodeBlockMatch = response.match(
            /```json\s*([\s\S]*?)\s*```/,
          );
          if (jsonCodeBlockMatch) {
            try {
              parsedOutput = JSON.parse(jsonCodeBlockMatch[1].trim());
              console.log('✅ Extracted JSON from markdown code block');
            } catch (codeBlockError) {
              console.log('JSON code block parsing failed:', codeBlockError);
            }
          }
        }

        // Fourth attempt: Use Gemini to repair invalid JSON
        if (!parsedOutput) {
          try {
            console.log('Attempting Gemini JSON repair...');
            const gemini = new Gemini();
            // Note: repairInvalidJson already returns a parsed object, not a string
            parsedOutput = await gemini.repairInvalidJson(
              response,
              'contextual-prompts',
            );
            console.log('✅ Successfully repaired JSON using Gemini');
          } catch (repairError) {
            console.error('Gemini JSON repair failed:', repairError);
          }
        }

        // Final fallback: return minimal valid structure
        if (!parsedOutput) {
          console.error('❌ All JSON parsing attempts failed');
          throw new Error(
            'Invalid JSON response from AI model and all repair attempts failed',
          );
        }
      }

      // Validate the structure of parsed output
      if (!parsedOutput || typeof parsedOutput !== 'object') {
        console.error('❌ Invalid parsedOutput structure');
        throw new Error('Invalid response structure from AI model');
      }

      // Ensure contextualPrompts is an array
      if (!Array.isArray(parsedOutput.contextualPrompts)) {
        console.warn(
          '⚠️ contextualPrompts is not an array, converting to empty array',
        );
        parsedOutput.contextualPrompts = [];
      }

      // Ensure summaryPrompt is a string
      if (typeof parsedOutput.summaryPrompt !== 'string') {
        console.warn('⚠️ summaryPrompt is not a string, setting default');
        parsedOutput.summaryPrompt = `# Code Quality Issues\n\n${parsedOutput.contextualPrompts.length} issues found. See individual prompts for details.`;
      }

      console.log(
        `✅ Successfully generated ${parsedOutput.contextualPrompts.length} contextual prompts`,
      );

      return parsedOutput;
    } catch (error) {
      console.error('Error generating contextual prompts:', error);
      throw new Error('Failed to generate contextual prompts');
    }
  }
}

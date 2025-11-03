import { BadRequestException } from '@nestjs/common';
import axios from 'axios';
import {
  ignoredExtensionsForFileScan,
  ignoredFilesForFileScan,
} from 'src/config/constants/unnecessary.files.constant';

// const ignoredFilesForFileScan = ['.gitignore'];
// const ignoredExtensionsForFileScan = ['.log', '.tmp'];

export const fetchGithubRepository = async (url, accessToken?: string) => {
  console.log('accessToken: ');
  return await axios.get(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
};

export const getUserAccessToken = async (code: string) => {
  try {
    const payload = {
      client_id: process.env.GITHUB_CLIENT_ID,
      client_secret: process.env.GITHUB_CLIENT_SECRET,
      code: code,
    };
    const githubResponse = await axios.post(
      `https://github.com/login/oauth/access_token`,
      payload,
    );

    const params = new URLSearchParams(githubResponse.data);

    // Extract the value of access_token
    const accessToken = params.get('access_token');
    if (!accessToken || accessToken == null) {
      throw new BadRequestException('Invalid access token');
    }

    return btoa(accessToken);
  } catch (error) {
    console.log(error.message);
    throw new BadRequestException('Error: ', error.message);
  }
};

export const fetchRepositories = async (token: string): Promise<any[]> => {
  try {
    let allRepositories: any[] = [];
    let page = 1;
    let totalRepositories = 0;

    while (true) {
      const response = await axios.get(
        `https://api.github.com/installation/repositories?per_page=100&page=${page}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );

      // Get the repositories from the current page
      const repositories = response.data.repositories;

      // Add the current page's repositories to the overall list
      allRepositories = allRepositories.concat(
        repositories.map((data: any) => ({
          repositoryId: data.id,
          name: data.name,
          language: data.language,
          private: data.private,
          description: data.description,
          owner: data.owner.login,
        })),
      );

      // Total number of repositories from the API
      totalRepositories = response.data.total_count;

      // If we've reached the last page (i.e., no more repositories to fetch), break the loop
      if (allRepositories.length >= totalRepositories) {
        break;
      }

      // Otherwise, increment the page number to fetch the next page of results
      page++;
    }

    console.log('Total repositories fetched:', allRepositories.length);
    return allRepositories;
  } catch (error) {
    console.error('Error fetching repositories:', error);
    throw new Error(error.message);
  }
};

export const fetchRepositoryBranches = async (
  token: string,
  accountInfo: { owner: string; repo: string },
): Promise<any[]> => {
  try {
    let allBranches: any[] = [];
    let page = 1;

    while (true) {
      const response = await axios.get(
        `https://api.github.com/repos/${accountInfo.owner}/${accountInfo.repo}/branches?per_page=100&page=${page}`,
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      );
      // If no branches are returned, stop the loop
      if (response.data.length === 0) {
        break;
      }

      // Add the current page's branches to the overall list
      allBranches = allBranches.concat(response.data);

      // Increment the page number to fetch the next set of branches
      page++;
    }

    console.log('Total branches fetched:', allBranches.length);
    return allBranches;
  } catch (error) {
    console.error('Error fetching branches:', error);
    throw new Error(error.message);
  }
};

export const fetchPrCommits = async (url: string, token): Promise<any> => {
  try {
    const response = await axios.get(url, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    return response.data;
  } catch (error) {
    console.log(error.message);
  }
};

export const commitInfo = async (data) => {
  try {
    const response = await axios.get(
      `https://api.github.com/repos/${data.owner}/${data.repo}/commits/${data.commitSha}`,
      {
        headers: { Authorization: `Bearer ${data.token}` },
      },
    );

    return response.data;
  } catch (error) {
    console.log(error.message);
  }
};

export const synchronizePrPatches = async (url) => {
  try {
    const resp = await axios.get(url, {
      headers: { Authorization: `Bearer ${process.env.GITHUB_API_TOKEN}` },
    });

    return parsePatchWithFile(resp.data);
  } catch (error) {
    console.log(error.message);
  }
};

export const fetchPrPatches = async (
  // url: string,
  token: string,
): Promise<any> => {
  try {
    const response = await axios.get(
      'https://api.github.com/repos/mudassir693/mini-microservices-blog-app/compare/50ef2c3c051796f557d253cd943ab965c3fb9079...5bcba56fbc5aa817a3acb2f5a8bad65419b3ed5d',
      {
        headers: { Authorization: `Bearer ${token}` },
      },
    );

    return parseGitHubPatchResponse(response.data.files);
  } catch (error) {
    console.log(error.message);
  }
};

export const fetchFiles = async (prInfo: any, path: string): Promise<any> => {
  try {
    const response = await axios.get(
      `https://raw.githubusercontent.com/${prInfo.owner}/${prInfo.repo}/${prInfo.head}/${path}`,
      {
        headers: {
          Authorization: `Bearer ${prInfo.token}`,
        },
      },
    );
    return response.data;
  } catch (error) {
    console.log(error.message);
  }
};
// common function use for github and bitbucket both
export const fetchFileByUrl = async (
  path: string,
  tokenData: {
    token: string;
    tokenData?: { sharedSecret: string; baseUrl: string; clientKey: string };
  },
): Promise<any> => {
  try {
    if (tokenData.token.startsWith(`JWT `)) {
      const response = await axios.get(`${path}`, {
        headers: {
          Authorization: tokenData.token,
        },
      });
      return { fileContent: response.data, newToken: null };
    }

    const response = await axios.get(`${path}`, {
      headers: {
        Authorization: `Bearer ${tokenData.token}`,
      },
    });
    return { fileContent: response.data, newToken: null };
  } catch (error) {
    // Handle 401 errors for Bitbucket JWT tokens
    if (
      error.response?.status === 401 &&
      tokenData.token.startsWith(`JWT `) &&
      tokenData.tokenData
    ) {
      console.log('Token expired in fetchFileByUrl, generating fresh token...');

      // Import getAuthToken function
      const { getAuthToken } = await import('./bitbucket.helper');

      // Generate a fresh token
      const newToken = getAuthToken(tokenData.tokenData, 'GET', path);

      // Update the token in the data object
      tokenData.token = newToken;

      // Retry the request with the new token
      const response = await axios.get(`${path}`, {
        headers: {
          Authorization: newToken,
        },
      });
      return { fileContent: response.data, newToken: newToken };
    }

    console.log(error.message);
    throw error;
  }
};

export const fetchPrFiles = async (
  prInfo: any,
  parsed = true,
): Promise<any> => {
  try {
    const response = await axios.get(
      `https://api.github.com/repos/${prInfo.owner}/${prInfo.repo}/pulls/${prInfo.prNumber}/files`,
      {
        headers: {
          Authorization: `Bearer ${prInfo.token}`,
        },
      },
    );
    if (parsed) {
      return parseGitHubPatchResponse(response.data);
    }
    return response.data;
  } catch (error) {
    console.log(error.message);
  }
};

export const commentPr = async (payload: any, prInfo: any): Promise<any> => {
  try {
    // Format enhanced comment based on enhancement type
    let commentBody = '';

    if (
      payload.enhancementType === 'CODE_REPLACEMENT' &&
      payload.improvedCodeBlock
    ) {
      // Code replacement with copy-paste solution
      commentBody = `## 🔧 ${payload.issue}
**Priority:** ${payload.priority} | **Category:** ${payload.category}

### 📍 Affected Code
\`\`\`${getFileExtension(payload.file)}
${payload.affectedCodeBlock?.codeLines?.join('\n') || payload.content}
\`\`\`

### ✨ Improved Code
\`\`\`${getFileExtension(payload.file)}
${payload.improvedCodeBlock.codeLines.join('\n')}
\`\`\`

${payload.improvedCodeBlock.explanation || ''}

### 📋 Analysis
${payload.reason}

---
*💡 You can copy and paste the improved code directly to fix this issue.*`;
    } else if (payload.enhancementType === 'SUGGESTION') {
      // Suggestion without code replacement
      commentBody = `## 💡 ${payload.issue}
**Priority:** ${payload.priority} | **Category:** ${payload.category}

### 📍 Code Location
\`\`\`${getFileExtension(payload.file)}
${payload.affectedCodeBlock?.codeLines?.join('\n') || payload.content}
\`\`\`

### 📋 Analysis & Recommendations
${payload.reason}

---
*📝 This requires manual review and implementation based on your specific requirements.*`;
    } else if (
      payload.enhancementType === 'SECURITY_FIX' &&
      payload.improvedCodeBlock
    ) {
      // Security fix with secure code
      commentBody = `## 🛡️ Security Issue: ${payload.issue}
**Priority:** ${payload.priority} | **Impact:** Security Vulnerability

### ⚠️ Vulnerable Code
\`\`\`${getFileExtension(payload.file)}
${payload.affectedCodeBlock?.codeLines?.join('\n') || payload.content}
\`\`\`

### 🔒 Secure Implementation
\`\`\`${getFileExtension(payload.file)}
${payload.improvedCodeBlock.codeLines.join('\n')}
\`\`\`

${payload.improvedCodeBlock.explanation || ''}

### 🔍 Security Analysis
${payload.reason}

---
*🚨 Please implement this security fix immediately to protect against potential vulnerabilities.*`;
    } else if (
      payload.enhancementType === 'REFACTOR' &&
      payload.improvedCodeBlock
    ) {
      // Refactoring suggestion
      commentBody = `## ♻️ ${payload.issue}
**Priority:** ${payload.priority} | **Focus:** Code Quality

### 📍 Current Implementation
\`\`\`${getFileExtension(payload.file)}
${payload.affectedCodeBlock?.codeLines?.join('\n') || payload.content}
\`\`\`

### 🎯 Refactored Code
\`\`\`${getFileExtension(payload.file)}
${payload.improvedCodeBlock.codeLines.join('\n')}
\`\`\`

${payload.improvedCodeBlock.explanation || ''}

### 📋 Refactoring Benefits
${payload.reason}

---
*✨ This refactoring will improve code maintainability and readability.*`;
    } else {
      // Fallback to original format for backward compatibility
      commentBody = `## ${payload.issue}
**Priority:** ${payload.priority}

### 📍 Code Location
\`\`\`${getFileExtension(payload.file)}
${payload.content}
\`\`\`

### 📋 Analysis
${payload.reason}`;
    }

    const response = await axios.post(
      `https://api.github.com/repos/${prInfo.owner}/${prInfo.repo}/pulls/${prInfo.prNumber}/comments`,
      {
        body: commentBody,
        commit_id: prInfo.lastCommit, // last commit
        path: payload.file,
        line: parseInt(payload.line),
        // start_line: 7,
      },
      {
        headers: { Authorization: `Bearer ${prInfo.token}` },
      },
    );

    return {
      isPrIssue: true,
    };
  } catch (error) {
    return {
      isPrIssue: false,
    };
  }
};

// Helper function to get file extension for syntax highlighting
function getFileExtension(filename: string): string {
  if (!filename) return '';

  const extension = filename.split('.').pop()?.toLowerCase();

  // Map file extensions to syntax highlighting languages
  const languageMap = {
    ts: 'typescript',
    js: 'javascript',
    tsx: 'tsx',
    jsx: 'jsx',
    py: 'python',
    java: 'java',
    cs: 'csharp',
    cpp: 'cpp',
    c: 'c',
    php: 'php',
    rb: 'ruby',
    go: 'go',
    rs: 'rust',
    kt: 'kotlin',
    swift: 'swift',
    html: 'html',
    css: 'css',
    scss: 'scss',
    json: 'json',
    yaml: 'yaml',
    yml: 'yaml',
    xml: 'xml',
    sql: 'sql',
    sh: 'bash',
    md: 'markdown',
  };

  return languageMap[extension] || extension || '';
}

export const commentPrSummary = async (
  prInfo: any,
  payload: any,
): Promise<any> => {
  try {
    console.log(
      'https://api.github.com/repos/${prInfo.owner}/${prInfo.repo}/issues/${prInfo.prNumber}/comments: ',
      `https://api.github.com/repos/${prInfo.owner}/${prInfo.repo}/issues/${prInfo.prNumber}/comments`,
      payload.issue,
    );
    const response = await axios.post(
      `https://api.github.com/repos/${prInfo.owner}/${prInfo.repo}/issues/${prInfo.prNumber}/comments`,
      {
        body: payload.issue,
        // start_line: 7,
      },
      {
        headers: { Authorization: `Bearer ${prInfo.token}` },
      },
    );

    return response.data;
  } catch (error) {
    console.log(error.message);
    console.log('payload: ', payload);
  }
};

export function parseGitHubPatchResponse(files) {
  return files
    .filter((file) => file.patch)
    .map((file) => {
      // Split the patch into chunks based on the @@ markers
      const changes = parsePatch(file.patch);

      return {
        file: file.filename,
        changes: changes,
      };
    });
}

function parsePatch(patch) {
  const lines = patch.split('\n');
  const changes = [];
  let currentChange = null;
  let currentLine = null;

  // Loop through each line in the patch
  lines.forEach((line) => {
    if (line.startsWith('@@')) {
      // This line marks the start of a new chunk
      if (currentChange) {
        changes.push(currentChange);
      }

      const match = line.match(/@@ -\d+(,\d+)? \+(\d+)(,\d+)? @@/);
      if (match) {
        currentLine = parseInt(match[2], 10); // Extract the starting line for additions
        currentChange = null; // Reset current change
      }
    } else if (line.startsWith('+')) {
      // Addition
      if (!currentChange || currentChange.type !== 'addition') {
        if (currentChange) {
          changes.push(currentChange);
        }
        currentChange = {
          type: 'addition',
          lines: [],
          startLine: currentLine,
          endLine: currentLine,
        };
      }
      currentChange.lines.push(line.substring(1)); // Remove the "+" sign
      currentLine++; // Increment the line number for additions
      currentChange.endLine = currentLine - 1;
    } else if (line.startsWith('-')) {
      // Deletion
      if (!currentChange || currentChange.type !== 'deletion') {
        if (currentChange) {
          changes.push(currentChange);
        }
        currentChange = {
          type: 'deletion',
          lines: [],
          startLine: currentLine,
          endLine: currentLine,
        };
      }
      currentChange.lines.push(line.substring(1)); // Remove the "-" sign
      currentChange.endLine = currentLine;
    } else if (!line.startsWith('\\')) {
      // Context or unchanged lines
      if (currentChange) {
        changes.push(currentChange);
        currentChange = null;
      }
      currentLine++; // Increment the line number for unchanged lines
    }
  });

  if (currentChange) {
    changes.push(currentChange);
  }

  return changes.map((change) => ({
    type: change.type,
    lines: change.lines,
    startLine: change.startLine,
    endLine: change.endLine,
  }));
}

function parsePatchWithFile(patch) {
  const lines = patch.split('\n');
  const changes = [];
  let currentChange = null;
  let currentLine = null;
  let currentFile = null;
  const diffHunk = null;

  lines.forEach((line) => {
    if (line.startsWith('diff --git')) {
      if (currentChange) changes.push(currentChange);
      currentChange = null;
      const match = line.match(/^diff --git a\/(.+) b\/(.+)$/);
      if (match) {
        currentFile = match[2];
      }
    } else if (line.startsWith('@@')) {
      // This line marks the start of a new chunk
      if (currentChange) {
        changes.push(currentChange);
      }

      const match = line.match(/@@ -\d+(,\d+)? \+(\d+)(,\d+)? @@/);
      if (match) {
        currentLine = parseInt(match[2], 10); // Extract the starting line for additions
        currentChange = null; // Reset current change
      }
    } else if (line.startsWith('+')) {
      if (!currentChange || currentChange.type !== 'addition') {
        if (currentChange) changes.push(currentChange);
        currentChange = {
          type: 'addition',
          file: currentFile,
          diffHunk,
          lines: [],
          startLine: currentLine,
          endLine: currentLine,
        };
      }
      currentChange.lines.push(line.substring(1));
      currentLine++;
      currentChange.endLine = currentLine - 1;
    } else if (line.startsWith('-')) {
      if (!currentChange || currentChange.type !== 'deletion') {
        if (currentChange) changes.push(currentChange);
        currentChange = {
          type: 'deletion',
          file: currentFile,
          diffHunk,
          lines: [],
          startLine: currentLine,
          endLine: currentLine,
        };
      }
      currentChange.lines.push(line.substring(1));
    } else if (!line.startsWith('\\')) {
      if (currentChange) {
        changes.push(currentChange);
        currentChange = null;
      }
      currentLine++;
    }
  });

  if (currentChange) changes.push(currentChange);

  return changes.map((change) => ({
    type: change.type,
    file: change.file,
    diffHunk: change.diffHunk,
    lines: change.lines,
    startLine: change.startLine,
    endLine: change.endLine,
  }));
}

export async function configureWebhook(
  repoInfo: {
    owner: string;
    repository: string;
  },
  token,
) {
  try {
    const response = await axios.post(
      `https://api.github.com/repos/${repoInfo.owner}/${repoInfo.repository}/hooks`,
      {
        name: 'web',
        active: true,
        events: ['push', 'pull_request'],
        config: {
          url: `${process.env.WEHBOOK_API}/webhooks/github`,
          content_type: 'json',
          insecure_ssl: 0,
        },
      },
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );
    console.log(response.data);
    return response.data;
  } catch (error) {
    console.log(error);
    throw new BadRequestException('Error: ', error.message);
  }
}

export async function getInstallationAccessToken(jwtToken, installationId) {
  try {
    const response = await axios.post(
      `https://api.github.com/app/installations/${installationId}/access_tokens`,
      {},
      {
        headers: {
          Authorization: `Bearer ${jwtToken}`,
          Accept: 'application/vnd.github.v3+json',
        },
      },
    );
    return response.data.token; // The installation access token
  } catch (error) {
    console.error('Error getting installation access token:', error.message);
    throw error;
  }
}

export async function githubRepositoryAccess(data: {
  owner: string;
  repo: string;
  branch: string;
  token: string;
}) {
  try {
    const response = await axios.get(
      `https://api.github.com/repos/${data.owner}/${data.repo}/git/trees/${data.branch}?recursive=1`,
      {
        headers: {
          Authorization: `Bearer ${data.token}`,
        },
      },
    );

    if (!response.data.tree) {
      throw new Error('Invalid repository structure.');
    }

    const files = response.data.tree;

    // List of files/extensions to ignore

    return files
      .filter(
        (fileData) =>
          fileData.type === 'blob' &&
          !ignoredFilesForFileScan.includes(
            fileData.path.split('/').pop() || '',
          ) &&
          !ignoredExtensionsForFileScan.some((ext) =>
            fileData.path.endsWith(ext),
          ),
      )
      .map((fileData) => ({
        name: fileData.path.split('/').pop(), // Extract filename
        filePath: `https://raw.githubusercontent.com/${data.owner}/${data.repo}/${data.branch}/${fileData.path}`,
        fileRelativePath: fileData.path,
      }));
  } catch (error) {
    console.error(error);
    throw new Error(error.message);
  }
}

export async function githubRepositoryStructure(data: {
  owner: string;
  repo: string;
  branch: string;
  token: string;
  path?: string;
}) {
  try {
    const response = await axios.get(
      `https://api.github.com/repos/${data.owner}/${data.repo}/git/trees/${data.branch}?recursive=1`,
      {
        headers: {
          Authorization: `Bearer ${data.token}`,
        },
      },
    );

    if (!response.data.tree) {
      throw new Error('Invalid repository structure.');
    }

    const files = response.data.tree;

    // Convert the flat list into a nested structure
    function buildTree(fileList: any[]) {
      const root: any[] = [];

      function addNode(filePath: string, type: string, sha?: string) {
        const parts = filePath.split('/');
        let currentLevel = root;

        parts.forEach((part, index) => {
          let existingNode = currentLevel.find((node) => node.name === part);

          if (!existingNode) {
            existingNode = {
              name: part,
              type: index === parts.length - 1 ? type : 'folder',
              path: filePath, // Include full path in response
              ...(type === 'file' ? { data: sha } : { children: [] }),
            };
            currentLevel.push(existingNode);
          }

          if (existingNode.type === 'folder') {
            currentLevel = existingNode.children;
          }
        });
      }

      fileList.forEach((file) => {
        if (file.type === 'blob') {
          addNode(file.path, 'file', file.sha);
        } else if (file.type === 'tree') {
          addNode(file.path, 'folder');
        }
      });

      return root;
    }

    const treeStructure = buildTree(files);

    // Function to find a specific path within the nested structure
    function findPath(structure: any[], targetPath: string) {
      const parts = targetPath.split('/');
      let currentLevel = structure;

      for (const part of parts) {
        const node = currentLevel.find((n) => n.name === part);
        if (!node) return null; // Path not found

        if (node.type === 'folder') {
          currentLevel = node.children;
        } else {
          return node; // Return file if it's the last part
        }
      }

      return currentLevel; // Return folder content
    }

    if (data.path) {
      return findPath(treeStructure, data.path) || null;
    }

    return treeStructure;
  } catch (error) {
    console.error(error);
    throw new Error(error.message);
  }
}

export async function bitbucketRepositoryStructure(data: {
  workspace: string;
  repo: string;
  branch: string;
  token: string;
  path?: string;
}) {
  try {
    const response = await axios.get(
      `https://api.bitbucket.org/2.0/repositories/${data.workspace}/${data.repo}/src/${data.branch}/`,
      {
        headers: {
          Authorization: data.token,
        },
      },
    );

    if (!response.data.values) {
      throw new Error('Invalid repository structure.');
    }

    const files = response.data.values;

    // Convert the flat list into a nested structure
    function buildTree(fileList: any[]) {
      const root: any[] = [];

      function addNode(filePath: string, type: string) {
        const parts = filePath.split('/');
        let currentLevel = root;

        parts.forEach((part, index) => {
          let existingNode = currentLevel.find((node) => node.name === part);

          if (!existingNode) {
            existingNode = {
              name: part,
              type: index === parts.length - 1 ? type : 'folder',
              path: filePath, // Include full path in response
              ...(type === 'file' ? {} : { children: [] }),
            };
            currentLevel.push(existingNode);
          }

          if (existingNode.type === 'folder') {
            currentLevel = existingNode.children;
          }
        });
      }

      fileList.forEach((file: { type: string; path: string }) => {
        if (file.type === 'commit_file') {
          addNode(file.path, 'file');
        } else {
          addNode(file.path, 'folder');
        }
      });

      return root;
    }

    const treeStructure = buildTree(files);

    // Function to find a specific path within the nested structure
    function findPath(structure: any[], targetPath: string) {
      const parts = targetPath.split('/');
      let currentLevel = structure;

      for (const part of parts) {
        const node = currentLevel.find((n) => n.name === part);
        if (!node) return null; // Path not found

        if (node.type === 'folder') {
          currentLevel = node.children;
        } else {
          return node; // Return file if it's the last part
        }
      }

      return currentLevel; // Return folder content
    }

    if (data.path) {
      return findPath(treeStructure, data.path) || null;
    }

    return treeStructure;
  } catch (error) {
    console.error(error);
    throw new Error(error.message);
  }
}

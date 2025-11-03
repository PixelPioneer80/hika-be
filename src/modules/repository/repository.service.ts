import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccountCredentialsType, RepositoryProvider } from '@prisma/client';
import { DeepSeek } from 'src/config/helpers/ai/deepseek.ai.helper';
import { repositorySettingsTemp } from 'src/config/helpers/prompt.transformer.helper';
import {
  fetchBitbucketRepositories,
  fetchBitbucketRepositoryBranches,
} from 'src/config/helpers/repositories/bitbucket.helper';
import {
  configureWebhook,
  fetchRepositories,
  fetchRepositoryBranches,
} from 'src/config/helpers/repositories/github.helper';
import { PrismaService } from 'src/prisma/prisma.service';
import { BillingService } from '../billing/billing.service';
import { AccountCredentialService } from './../accountCredentials/accountCredentials.service';
import {
  CreateCustomFlagsRequestDto,
  GithubRepository,
  GithubRepositoryBranches,
  RegisterRepositoryRequestDto,
  UpdateRepositoryRequestDto,
  UpdateRepositorySettingsPromptRequestDto,
} from './dto/repository.request.dto';

@Injectable()
export class RepositoryService {
  constructor(
    private readonly _prismaService: PrismaService,
    private readonly _accountCredentialService: AccountCredentialService,
    private readonly _billingService: BillingService,
  ) {}

  async githubRepositoryBranches(
    params: GithubRepositoryBranches,
    accountId: string,
  ) {
    try {
      // repository\
      const repository = await this._prismaService.repository.findFirst({
        where: { owner: params.owner, name: params.repo },
        include: { organization: true },
      });
      if (repository) {
        const organizationAccount =
          await this._prismaService.organizationAccounts.findFirst({
            where: { role: 'ADMIN', organizationId: repository.organizationId },
            include: { account: true },
          });
        if (organizationAccount?.accountId) {
          accountId = organizationAccount.accountId;
        }
      } else if (params.organizationId) {
        const organizationAccount =
          await this._prismaService.organizationAccounts.findFirst({
            where: { role: 'ADMIN', organizationId: params.organizationId },
            include: { account: true },
          });
        if (organizationAccount?.accountId) {
          accountId = organizationAccount.accountId;
        }
      }
      const credentialPayload = {
        accountId,
      };
      let repositoryBranches;
      const accountCredentials =
        await this._accountCredentialService.getAccountToken(credentialPayload);
      console.log('accountCredentials: ', accountCredentials);
      if (
        accountCredentials.accountType ===
        AccountCredentialsType.BITBUCKET_TOKEN
      ) {
        repositoryBranches = (
          await fetchBitbucketRepositoryBranches({
            token: accountCredentials.decryptedToken,
            workspace: accountCredentials.payload.workspace,
            repoSlug: params.repo.replace(' ', '-'),
          })
        ).map((data) => ({ name: data.name }));
      } else {
        repositoryBranches = await fetchRepositoryBranches(
          accountCredentials.decryptedToken,
          params,
        );
      }
      return {
        branches: repositoryBranches,
      };
    } catch (error) {
      console.error(error);
      return {
        branches: [],
      };
    }
  }

  async bitbucketRepositoryBranches(repoSlug: string) {
    try {
      //
      const credentials = {
        key: 'hikaflow-app',
        publicKey:
          'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQCBFq+6Iq5J9AZzTZQfZEba9udHTIJToJnoDvWVHk8jKZIrMrVT1oJoAec84+nBhiO/8neqvbTlD7MeIb5aTDZo8YVhBKmQuEJ5RY56EakoR4x5oILsz/Ki5O4nGWSeTCCG1hj4heVsUi77umkYG5sZyHKNO+P+SwctTH1GEBDwswIDAQAB',
        clientKey:
          'ari:cloud:bitbucket::app/{1d6b015c-cbfe-4fe8-821f-b8fc294efaed}/hikaflow-app',
        baseUrl: 'https://bitbucket.org',
        productType: 'bitbucket',
        eventType: 'installed',
        sharedSecret:
          'ATBC83asnGHfhjLlAINqCXEtdTvrAcAzKBaLpz7P1riaIf42A43A9F648A1',
        actor: {
          type: 'user',
          uuid: '1d6b015c-cbfe-4fe8-821f-b8fc294efaed',
          account_id: '5f06b9240b38b100226bf87e',
        },
        baseApiUrl: 'https://api.bitbucket.org',
        principal: {
          display_name: 'muhammad mudassir',
          links: { self: [Object], avatar: [Object], html: [Object] },
          created_on: '2021-03-22T12:30:34.628931+00:00',
          is_active: true,
          type: 'user',
          uuid: '{1d6b015c-cbfe-4fe8-821f-b8fc294efaed}',
          has_2fa_enabled: null,
          properties: {},
          is_staff: false,
          account_id: '5f06b9240b38b100226bf87e',
          nickname: 'muhammad mudassir',
          account_status: 'active',
          location: null,
          zoneinfo: null,
          organization: null,
          department: null,
          job_title: null,
        },
        user: {
          display_name: 'muhammad mudassir',
          links: { self: [Object], avatar: [Object], html: [Object] },
          created_on: '2021-03-22T12:30:34.628931+00:00',
          is_active: true,
          type: 'user',
          uuid: '{1d6b015c-cbfe-4fe8-821f-b8fc294efaed}',
          has_2fa_enabled: null,
          properties: {},
          is_staff: false,
          account_id: '5f06b9240b38b100226bf87e',
          nickname: 'muhammad mudassir',
          account_status: 'active',
          location: null,
          zoneinfo: null,
          organization: null,
          department: null,
          job_title: null,
        },
      };
    } catch (error) {
      console.log(error);
    }
  }

  async githubRepositories(params: GithubRepository, accountId: string) {
    try {
      if (params.organizationId) {
        const organizationAccount =
          await this._prismaService.organizationAccounts.findFirst({
            where: { role: 'ADMIN', organizationId: params.organizationId },
            include: { account: true },
          });
        accountId = organizationAccount.accountId;
      }

      const credentialPayload = {
        accountId,
        // type: AccountCredentialsType.GITHUB_TOKEN,
      };
      const accountGithubCredentials =
        await this._accountCredentialService.getAccountToken(credentialPayload);
      let remoteRepositories;
      if (
        accountGithubCredentials.accountType ===
        AccountCredentialsType.BITBUCKET_TOKEN
      ) {
        remoteRepositories = await fetchBitbucketRepositories({
          token: accountGithubCredentials.decryptedToken,
          workspace: accountGithubCredentials.payload.workspace,
        });

        remoteRepositories = remoteRepositories.map((data) => ({
          repositoryId: data.uuid,
          private: data.is_private,
          owner: data.owner.display_name,
          language: data.language,
          description: data.description,
          name: data.name,
        }));
      } else {
        remoteRepositories = await fetchRepositories(
          accountGithubCredentials.decryptedToken,
        );
      }

      const accountRepositoriesNames = (
        await this._prismaService.accountRepository.findMany({
          where: { accountId: accountId },
          select: { repository: { select: { name: true } } },
        })
      ).map((repo) => repo.repository.name);

      const filteredRepositories = remoteRepositories.filter(
        (data) => !accountRepositoriesNames.includes(data.name),
      );

      return {
        repositories: filteredRepositories,
      };
    } catch (error) {
      console.log('Error: ', error.message);
      throw new BadRequestException(error.message);
    }
  }

  async registerRepository(
    data: RegisterRepositoryRequestDto,
    accountId: string,
  ) {
    const prisma = this._prismaService; // Assuming _prismaService is already initialized

    data.repositoryId = data.repositoryId.toString();

    try {
      const accountData = await this._prismaService.account.findUnique({
        where: {
          id: accountId,
        },
        include: {
          accountOrganization: true,
        },
      });

      // Find organization of the account
      let organizationId: string;
      if (data.organizationId) {
        organizationId = data.organizationId;
      } else if (accountData.accountOrganization.length > 0) {
        organizationId = accountData.accountOrganization[0].organizationId;
      } else {
        throw new BadRequestException('No organization found for the account');
      }

      // Check if this is a trial account and if it can add more projects
      const canAddResult =
        await this._billingService.canAddProjectToTrial(organizationId);
      if (!canAddResult.canAdd) {
        throw new BadRequestException(canAddResult.reason);
      }

      // Use a Prisma transaction to ensure both operations are atomic
      const organizationAccount =
        await this._prismaService.organizationAccounts.findFirst({
          where: { role: 'ADMIN', organizationId: data.organizationId },
          include: { account: true },
        });
      accountId = organizationAccount.accountId;

      let isRepositoryExist = await prisma.repository.findFirst({
        where: {
          repositoryId: data.repositoryId,
        },
      });
      if (isRepositoryExist) {
        throw new BadRequestException('Repository already exists');
      }

      const result = await prisma.$transaction(async (prismaTransaction) => {
        // Create the repository

        const credentialPayload = {
          accountId,
          // type: AccountCredentialsType.GITHUB_TOKEN,
        };

        const accountCredentials =
          await this._accountCredentialService.getAccountToken(
            credentialPayload,
          );

        const repositoryProvider =
          accountCredentials.accountType ==
          AccountCredentialsType.BITBUCKET_TOKEN
            ? RepositoryProvider.BITBUCKET
            : RepositoryProvider.GITHUB;

        const repository = await prismaTransaction.repository.create({
          data: {
            provider: repositoryProvider,
            name: data.name,
            repositoryId: data.repositoryId.toString(),
            description: data.description,
            language: data.language || '',
            private: data.private,
            baseBranch: data.baseBranch,
            owner: data.owner.replace(' ', '-'),
            organizationId: data.organizationId,
          },
        });

        // Create the accountRepository linking the account with the repository
        await prismaTransaction.accountRepository.create({
          data: {
            accountId: accountId,
            repositoryId: repository.id,
            organizationId: data.organizationId,
          },
        });

        // Return the repository or any result to commit the transaction

        const repositorySettingsPayload = repositorySettingsTemp.map(
          (data) => ({
            repositoryId: repository.repositoryId,
            key: data.key,
            description: data.description,
            prompt: data.prompt,
            active: data.active,
            category: data.category,
          }),
        );

        // Batch insert all repository settings
        await prismaTransaction.repositorySettings.createMany({
          data: repositorySettingsPayload,
        });

        if (
          accountCredentials.accountType === AccountCredentialsType.GITHUB_TOKEN
        ) {
          const repoPayload = {
            owner: data.owner,
            repository: data.name,
          };
          try {
            await configureWebhook(
              repoPayload,
              accountCredentials.decryptedToken,
            );
          } catch (error) {
            console.log(error);
          }
        }

        return repository; // You can return what you want here (e.g., repository details)
      });

      // configureWebhook

      // Log the repository registration usage
      try {
        // Get the subscription for this organization
        const subscription =
          await this._billingService.getSubscriptionByOrganizationId(
            organizationId,
          );

        await this._billingService.createUsageLog({
          subscriptionId: subscription.id,
          organizationId,
          repositoryId: result.repositoryId, // Use the ID from the result
          type: 'REPOSITORY_REGISTRATION',
          description: `Repository ${data.name} registered by account ${accountId}`,
        });
      } catch (logError) {
        console.error('Error logging repository registration:', logError);
      }

      // If the transaction was successful, return the result or a success message
      return result;
    } catch (error) {
      console.error(error.message); // Log the error for debugging
      throw new BadRequestException(error.message); // Throw a detailed error
    }
  }

  async analyzeFiles() {
    try {
      const codeFiles = [
        {
          filename: 'greet.js',
          patch:
            'function greet(name) { if (name==false) { console.error("Name is required"); return; } return `Hello, ${name}!`; } const user = "Alice"; console.log(greet(user));',
        },
        // { name: 'file2.py', content: 'def greet(name): if not name: print("Name is required") return return f"Hello, {name}!" user = "Alice" print(greet(user))' }
      ];

      // let geminiWrapper = new Gemini();
      const deepSeekWrapper = new DeepSeek();

      return await deepSeekWrapper.processCodeFiles(codeFiles);
    } catch (error) {
      console.log(error.message);
      throw new BadRequestException(error.message);
    }
  }

  async accountRepositories(accountId: string) {
    try {
      const accountOrganizations =
        await this._prismaService.organizationAccounts.findMany({
          where: { accountId: accountId },
          include: {
            organization: {
              include: {
                subscriptions: {
                  // where: {
                  //   endDate: {
                  //     gte: new Date(),
                  //   },
                  // },
                  include: {
                    pricingPlan: {
                      select: { planType: true, name: true },
                    },
                  },
                },
              },
            },
          },
        });

      const organizationIds = accountOrganizations.map(
        (data) => data.organizationId,
      );

      const repositoryOrganizationMapping = organizationIds.map((data) =>
        this._prismaService.repository.findMany({
          where: { organizationId: data },
        }),
      );

      const organizationRepositories = await Promise.all(
        repositoryOrganizationMapping,
      );
      return {
        repositories: accountOrganizations.map((data, index) => ({
          ...data.organization,
          isAdmin: data.role !== 'MEMBER',
          organizationRepositories: organizationRepositories[index],
          role: data.role,
        })),
      };
    } catch (error) {
      console.log(error.message);
    }
  }

  async dashboardStats(accountId: string) {
    try {
      const organizations =
        await this._prismaService.organizationAccounts.findMany({
          where: {
            accountId: accountId,
          },
        });
      const organizationIds = organizations.map((data) => data.organizationId);
      const accountRepository =
        await this._prismaService.accountRepository.findMany({
          where: {
            organizationId: { in: organizationIds },
          },
          include: {
            repository: true,
          },
        });
      if (!accountRepository)
        throw new BadRequestException('Account not found');

      const repositoryIds = accountRepository.map(
        (data) => data.repository.repositoryId,
      );

      console.log('repositoryIds: ', repositoryIds);
      const pullRequests = await this._prismaService.pullRequest.findMany({
        where: {
          repositoryId: { in: repositoryIds },
          summary: { not: '' },
        },
      });
      if (!pullRequests.length)
        return {
          pullRequests: 0,
          comments: 0,
          securityIssues: 0,
          codeIssues: 0,
        };

      const commentCount = await this._prismaService.comment.count({
        where: { repositoryId: { in: repositoryIds } },
      });

      const codeSmellIssuesCount = await this._prismaService.comment.count({
        where: {
          repositoryId: { in: repositoryIds },
          issueCategory: 'CodeSmells',
        },
      });

      const securityIssuesCount = await this._prismaService.comment.count({
        where: {
          repositoryId: { in: repositoryIds },
          issueCategory: 'SecurityConcerns',
        },
      });

      return {
        pullRequests: pullRequests.length,
        comments: commentCount,
        securityIssues: securityIssuesCount,
        codeIssues: codeSmellIssuesCount,
      };
    } catch (error) {
      console.log(error.message);
      throw new BadRequestException(error.message);
    }
  }

  async repositoryStats(repositoryId: string, accountId: string) {
    try {
      const repository = await this._prismaService.accountRepository.findFirst({
        where: {
          repositoryId: repositoryId,
        },
        include: {
          repository: true,
        },
      });
      if (!repository) throw new BadRequestException('Repository not found');

      const repositoryGithubId = repository.repository.repositoryId;

      const pullRequests = await this._prismaService.pullRequest.findMany({
        where: {
          repositoryId: repositoryGithubId,
          summary: { not: '' },
        },
      });

      const commentCount = await this._prismaService.comment.count({
        where: { repositoryId: repositoryGithubId },
      });

      const codeSmellIssuesCount = await this._prismaService.comment.count({
        where: {
          repositoryId: repositoryGithubId,
          issueCategory: 'CodeSmells',
        },
      });

      const securityIssuesCount = await this._prismaService.comment.count({
        where: {
          repositoryId: repositoryGithubId,
          issueCategory: 'SecurityConcerns',
        },
      });

      const deadCode = await this._prismaService.comment.count({
        where: {
          repositoryId: repositoryGithubId,
          issue: 'Dead Code',
        },
      });

      const duplicateCode = await this._prismaService.comment.count({
        where: {
          repositoryId: repositoryGithubId,
          issue: 'Duplicate Code',
        },
      });

      const hardcodedSecret = await this._prismaService.comment.count({
        where: {
          repositoryId: repositoryGithubId,
          issue: 'Use of Hardcoded Secrets',
        },
      });

      const topSecurityIssues = await this._prismaService.comment.groupBy({
        by: ['issue'],
        where: {
          repositoryId: repositoryGithubId,
          issueCategory: 'SecurityConcerns',
        },
        _count: { issue: true },
        orderBy: { _count: { issue: 'desc' } },
        take: 5,
      });

      // Get the top 5 most recurring CodeSmells & SeriousIssues
      const topCodeSmellIssues = await this._prismaService.comment.groupBy({
        by: ['issueCategory', 'issue'],
        where: {
          repositoryId: repositoryGithubId,
          issueCategory: { in: ['CodeSmells', 'SeriousIssues'] },
        },
        _count: { issue: true },
        orderBy: { _count: { issue: 'desc' } },
        take: 5,
      });

      // Get severity breakdown for all issues
      const severityBreakdown = await this._prismaService.comment.groupBy({
        by: ['severity'],
        where: {
          repositoryId: repositoryGithubId,
        },
        _count: { severity: true },
      });

      // Get severity breakdown for security issues only
      const securitySeverityBreakdown =
        await this._prismaService.comment.groupBy({
          by: ['severity'],
          where: {
            repositoryId: repositoryGithubId,
            issueCategory: 'SecurityConcerns',
          },
          _count: { severity: true },
        });

      // Get severity breakdown for code issues only
      const codeSeverityBreakdown = await this._prismaService.comment.groupBy({
        by: ['severity'],
        where: {
          repositoryId: repositoryGithubId,
          issueCategory: { in: ['CodeSmells', 'SeriousIssues'] },
        },
        _count: { severity: true },
      });

      // NEW: Get project size metrics from repository scan
      const repositoryScan = await this._prismaService.repositoryScan.findFirst(
        {
          where: {
            repositoryId: repositoryId,
          },
          select: {
            totalFiles: true,
            totalFilesScanned: true,
          },
        },
      );

      // Calculate project size metrics using actual file counts
      const totalFiles = repositoryScan?.totalFiles || 100;
      const totalFilesScanned = repositoryScan?.totalFilesScanned || 50;

      const projectSize = {
        totalFiles,
        activeFiles: totalFilesScanned,
        // Add project size category for better context
        sizeCategory:
          totalFiles < 200
            ? 'Small'
            : totalFiles < 500
              ? 'Medium'
              : totalFiles < 1000
                ? 'Large'
                : 'Enterprise',
      };

      // NEW: Get issue counts by actual status from database
      const activeIssues = await this._prismaService.comment.count({
        where: {
          repositoryId: repositoryGithubId,
          status: 'OPEN', // Only count OPEN issues as active
        },
      });

      const resolvedIssues = await this._prismaService.comment.count({
        where: {
          repositoryId: repositoryGithubId,
          status: 'OUTDATED', // OUTDATED means resolved/fixed
        },
      });

      const ignoredIssues = await this._prismaService.comment.count({
        where: {
          repositoryId: repositoryGithubId,
          isIgnored: true,
        },
      });

      // NEW: Get recently resolved issues (last 30 days) - actual resolved issues
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

      const recentlyResolvedIssues = await this._prismaService.comment.groupBy({
        by: ['severity'],
        where: {
          repositoryId: repositoryGithubId,
          status: 'OUTDATED', // Recently resolved
          updatedAt: {
            gte: thirtyDaysAgo,
          },
        },
        _count: { severity: true },
      });

      // NEW: Get active issues by severity (only OPEN issues)
      const activeSeverityBreakdown = await this._prismaService.comment.groupBy(
        {
          by: ['severity'],
          where: {
            repositoryId: repositoryGithubId,
            status: 'OPEN', // Only OPEN issues
          },
          _count: { severity: true },
        },
      );

      // Format severity data for easy frontend consumption
      const formatSeverityData = (severityData) => {
        const result = { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 };
        severityData.forEach((item) => {
          const severity = item.severity.toUpperCase();
          if (result.hasOwnProperty(severity)) {
            result[severity] = item._count.severity;
          }
        });
        return result;
      };

      const isAlreadyScanned =
        await this._prismaService.repositoryScan.findFirst({
          where: {
            repositoryId: repositoryId,
          },
        });

      // Calculate issue density (issues per 100 files) - much more accurate!
      const totalIssues = securityIssuesCount + codeSmellIssuesCount;
      const issueDensity = {
        security: (securityIssuesCount / projectSize.totalFiles) * 100,
        code: (codeSmellIssuesCount / projectSize.totalFiles) * 100,
        overall: (totalIssues / projectSize.totalFiles) * 100,
        // Add density category for better context
        category: (() => {
          const density = (totalIssues / projectSize.totalFiles) * 100;
          if (density < 20) return 'Excellent'; // < 5 issues per 100 files
          if (density < 35) return 'Good'; // 5-14 issues per 100 files
          if (density < 50) return 'Fair'; // 15-24 issues per 100 files
          if (density < 200) return 'Poor'; // 25-39 issues per 100 files
          return 'Critical'; // 40+ issues per 100 files
        })(),
      };

      return {
        pullRequests: pullRequests.length,
        comments: commentCount,
        securityIssues: securityIssuesCount,
        codeIssues: codeSmellIssuesCount,
        deadCode,
        duplicateCode,
        hardcodedSecret,
        topSecurityIssues,
        topCodeSmellIssues,
        // NEW: Real severity breakdown data
        severityBreakdown: formatSeverityData(severityBreakdown),
        securitySeverityBreakdown: formatSeverityData(
          securitySeverityBreakdown,
        ),
        codeSeverityBreakdown: formatSeverityData(codeSeverityBreakdown),
        // NEW: Active issues by severity (for improved health scoring)
        activeSeverityBreakdown: formatSeverityData(activeSeverityBreakdown),
        // NEW: Recent improvements (last 30 days)
        recentImprovements: formatSeverityData(recentlyResolvedIssues),
        // NEW: Project size metrics
        projectSize,
        // NEW: Issue density metrics
        issueDensity,
        // NEW: Issue status tracking with real data
        issuesByStatus: {
          active: activeIssues,
          resolved: resolvedIssues,
          ignored: ignoredIssues,
          total: activeIssues + resolvedIssues + ignoredIssues,
        },
        // Calculate high priority issues (HIGH + CRITICAL only)
        highPriorityIssues: {
          total: severityBreakdown
            .filter((s) =>
              ['HIGH', 'CRITICAL', 'MEDIUM', 'LOW'].includes(
                s.severity.toUpperCase(),
              ),
            )
            .reduce((sum, s) => sum + s._count.severity, 0),
          security: securitySeverityBreakdown
            .filter((s) =>
              ['HIGH', 'CRITICAL', 'MEDIUM', 'LOW'].includes(
                s.severity.toUpperCase(),
              ),
            )
            .reduce((sum, s) => sum + s._count.severity, 0),
          code: codeSeverityBreakdown
            .filter((s) =>
              ['HIGH', 'CRITICAL', 'MEDIUM', 'LOW'].includes(
                s.severity.toUpperCase(),
              ),
            )
            .reduce((sum, s) => sum + s._count.severity, 0),
        },
        isScanned: isAlreadyScanned ? true : false,
        repositoryScanStatus: isAlreadyScanned ? isAlreadyScanned.status : null,
      };
    } catch (error) {
      console.log(error.message);
      throw new BadRequestException(error.message);
    }
  }

  async getRepository(query: any, includes) {
    try {
      const whereParams = {
        ...query,
      };

      const include = {
        ...includes,
      };
      const repository = await this._prismaService.repository.findFirst({
        where: whereParams,
        include,
      });
      if (!repository) throw new BadRequestException('Repository not found');
      return repository;
    } catch (error) {
      console.log(error.message);
      throw new BadRequestException(error.message);
    }
  }

  async getRepositoryById(
    id: string,
    organizationId: string,
    accountId: string,
  ) {
    try {
      const accountOrganization =
        await this._prismaService.organizationAccounts.findFirst({
          where: {
            accountId: accountId,
          },
        });

      const repository = await this._prismaService.accountRepository.findFirst({
        where: {
          repositoryId: id,
          // accountId: accountId,
          organizationId: organizationId,
        },
        include: {
          repository: true,
        },
      });
      return repository;
    } catch (error) {
      console.log('error::: ', error.message);
      throw new BadRequestException(error.message);
    }
  }

  async updateRepository(
    repositoryId: string,
    accountId: string,
    payload: UpdateRepositoryRequestDto,
  ) {
    try {
      const repository = await this._prismaService.accountRepository.findFirst({
        where: {
          repositoryId: repositoryId,
          // TODO this can only be done by organization user having role MANAGER || ADMIN
          // accountId: accountId,
        },
        include: {
          repository: true,
        },
      });
      if (!repository) throw new BadRequestException('Repository not found');
      await this._prismaService.repository.update({
        where: { id: repository.repositoryId },
        data: payload,
      });
    } catch (error) {
      console.log(error.message);
      throw new BadRequestException(error.message);
    }
  }

  async updateRepositorySettingsPrompt(
    data: UpdateRepositorySettingsPromptRequestDto,
  ) {
    try {
      const count = await this._prismaService.repositorySettings.count({
        where: { key: data.key },
      });
      const resp = await this._prismaService.repositorySettings.updateMany({
        where: { key: data.key },
        data: { prompt: data.prompt },
      });
      return { success: true };
    } catch (error) {
      console.log(error.message);
      throw new BadRequestException(error.message);
    }
  }

  async updateRepositorySettingsCustomPrompt(
    settingId: string,
    customPrompt: string,
  ) {
    try {
      return await this._updateRepositorySetting(settingId, { customPrompt });
    } catch (error) {
      console.log(error.message);
      throw new BadRequestException(error.message);
    }
  }

  async createRepositorySetting(
    repositoryId: string,
    data: CreateCustomFlagsRequestDto[],
  ) {
    try {
      // Fetch all repositories
      const repository = await this._prismaService.repository.findUnique({
        where: { id: repositoryId },
        include: {
          repositorySettings: true,
        },
      });

      if (!repository) {
        throw new BadRequestException('Repository not found');
      }

      let filteredQueries = data.filter((newFilter) => {
        return !repository.repositorySettings
          .map((data) => data.key)
          .includes(newFilter.key);
      });

      // Prepare all repository settings in a single array
      const repositorySettingsPayload = filteredQueries.map((data) => ({
        repositoryId: repository.repositoryId,
        key: data.key,
        description: data.description,
        prompt: data.prompt,
        active: data.active,
        category: data.category,
      }));

      // Batch insert all repository settings
      await this._prismaService.repositorySettings.createMany({
        data: repositorySettingsPayload,
      });
    } catch (error) {
      console.error('Error creating repository settings:', error);
      throw new BadRequestException(
        'Failed to create repository settings. Please check the logs for more details.',
      );
    }
  }

  async createRepositorySettings() {
    try {
      // Fetch all repositories
      const repositories = await this._prismaService.repository.findMany({
        include: { repositorySettings: true },
      });

      // Extract repository IDs
      const repositoryIds = repositories
        .filter((data) => data.repositorySettings.length == 0)
        .map((repository) => repository.repositoryId);

      // Prepare all repository settings in a single array
      const repositorySettingsPayload = repositorySettingsTemp.flatMap((data) =>
        repositoryIds.map((repositoryId) => ({
          repositoryId,
          key: data.key,
          description: data.description,
          prompt: data.prompt,
          active: data.active,
          category: data.category,
        })),
      );

      // Batch insert all repository settings
      await this._prismaService.repositorySettings.createMany({
        data: repositorySettingsPayload,
      });
    } catch (error) {
      console.error('Error creating repository settings:', error);
      throw new BadRequestException(
        'Failed to create repository settings. Please check the logs for more details.',
      );
    }
  }

  async updateRepositorySettings(id: string, customData: any = null) {
    try {
      const repositorySetting =
        await this._prismaService.repositorySettings.findUnique({
          where: { id },
        });
      if (!repositorySetting)
        throw new NotFoundException('Repository setting not found');

      if (customData) {
        // Update custom data (like customPrompt)
        return await this._updateRepositorySetting(id, customData);
      } else {
        // Toggle active status
        return await this._updateRepositorySetting(id, {
          active: !repositorySetting.active,
        });
      }

      return {
        success: true,
      };
    } catch (error) {
      console.log(error.message);
      throw new BadRequestException(error.message);
    }
  }

  async fetchRepositorySettings(repositoryId: string) {
    try {
      const repository = await this._prismaService.repository.findFirst({
        where: { id: repositoryId },
        include: { repositorySettings: true },
      });
      if (!repository) throw new NotFoundException('Repository not found');
      return repository.repositorySettings;
    } catch (error) {
      console.log(error.message);
      throw new BadRequestException(error.message);
    }
  }

  private async _updateRepositorySetting(id: string, data: any) {
    try {
      await this._prismaService.repositorySettings.update({
        where: { id },
        data,
      });
      return { success: true };
    } catch (error) {
      console.log(error.message);
      throw new BadRequestException(error.message);
    }
  }
}

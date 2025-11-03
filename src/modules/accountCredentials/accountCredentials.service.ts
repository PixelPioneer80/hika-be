import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AccountCredentialsType } from '@prisma/client';
import { getJwtToken } from 'src/config/helpers/jwt.helper';
import { getAuthToken } from 'src/config/helpers/repositories/bitbucket.helper';
import { getInstallationAccessToken } from 'src/config/helpers/repositories/github.helper';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  RegisterAccountCredentialRequestDto,
  RegisterBitbucketAccountCredentialRequestDto,
  RetrieveAccountCredentialsRequestDto,
} from './dto/accountCredentials.request.dto';

@Injectable()
export class AccountCredentialService {
  constructor(private readonly _prismaService: PrismaService) {}

  async register(data: RegisterAccountCredentialRequestDto, accountId: string) {
    try {
      const credExist = await this._prismaService.accountCredentials.findFirst({
        where: { accountId: accountId, type: data.type },
      });
      if (credExist) {
        await this._prismaService.accountCredentials.update({
          where: { id: credExist.id },
          data: { value: data.value },
        });
      } else {
        await this._prismaService.accountCredentials.create({
          data: {
            type: data.type,
            value: data.value,
            accountId: accountId,
          },
        });
      }

      return {
        Save: true,
      };
    } catch (error) {
      console.log(error.message);
      throw new BadRequestException(error.message);
    }
  }

  async registerBitbucketSecret(
    data: RegisterBitbucketAccountCredentialRequestDto,
  ) {
    try {
      const bitbucketSecret =
        await this._prismaService.bitbucketSecret.findFirst({
          where: { clientKey: data.clientKey },
        });

      if (!bitbucketSecret) {
        throw new NotFoundException('Bitbucket secret not found.');
      }

      await this._prismaService.accountCredentials.create({
        // TODO need to test
        data: {
          type: AccountCredentialsType.BITBUCKET_TOKEN,
          value: data.clientKey,
          bitbucketSecret: bitbucketSecret.data,
          accountId: data.accountId,
        },
      });

      return { success: true };

      // return this._prismaService.bitbucketSecret.create({ data: data });
    } catch (error) {
      console.log(error.message);
      throw new BadRequestException(error.message);
    }
  }

  async getAccountToken(data: RetrieveAccountCredentialsRequestDto) {
    try {
      const accountCredential: any =
        await this._prismaService.accountCredentials.findFirst({
          where: { accountId: data.accountId },
        });
      if (!accountCredential) {
        throw new NotFoundException('Account credential not found.');
      }
      let authToken: string;
      if (accountCredential.type === AccountCredentialsType.BITBUCKET_TOKEN) {
        authToken = getAuthToken(
          {
            // @ts-ignore
            sharedSecret: accountCredential.bitbucketSecret?.sharedSecret,
            // @ts-ignore
            baseUrl: accountCredential.bitbucketSecret?.baseApiUrl,
            // @ts-ignore
            clientKey: accountCredential.bitbucketSecret?.clientKey,
          },
          'GET',
          '/2.0/repositories',
        );
      } else {
        const token = await getJwtToken(); // fetch JWT token
        authToken = await getInstallationAccessToken(
          token,
          accountCredential.value,
        );
      }
      return {
        decryptedToken: authToken,
        accountType: accountCredential.type,
        tokenData:
          accountCredential.type === AccountCredentialsType.BITBUCKET_TOKEN
            ? {
                sharedSecret: accountCredential.bitbucketSecret?.sharedSecret,
                baseUrl: accountCredential.bitbucketSecret?.baseApiUrl,
                clientKey: accountCredential.bitbucketSecret?.clientKey,
              }
            : null,
        payload:
          accountCredential.type === AccountCredentialsType.BITBUCKET_TOKEN
            ? {
                workspace:
                  accountCredential?.bitbucketSecret.user.display_name.replace(
                    ' ',
                    '-',
                  ),
              }
            : null,
      };
    } catch (error) {
      console.log(error.message);
      throw new BadRequestException(error.message);
    }
  }

  async storeBitbucketToken(data: any) {
    try {
      await this._prismaService.bitbucketSecret.create({
        data: {
          clientKey: data.clientKey,
          data: data,
        },
      });
      return {
        success: true,
      };
    } catch (error) {
      console.log(error.message);
      throw new BadRequestException(error.message);
    }
  }
}

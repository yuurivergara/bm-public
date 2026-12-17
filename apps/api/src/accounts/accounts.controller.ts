import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import { z } from 'zod';
import { authRateLimitSettings } from '../auth/auth.controller';
import { PASSWORD_MIN_LENGTH } from '../auth/crypto';
import { Public } from '../auth/decorators';
import { ZodPipe } from '../common/http';
import { Ctx, type RequestContext } from '../common/request-context';
import { AccountsService } from './accounts.service';

const email = z.string().trim().toLowerCase().email().max(254);
const code = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'O código tem 6 números');
const password = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `A senha precisa de pelo menos ${PASSWORD_MIN_LENGTH} caracteres`)
  .max(256);

const signupSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email,
  password,
  companyName: z.string().trim().min(2).max(120),
});
const emailSchema = z.object({ email });
const verifySchema = z.object({ email, code });
const resetSchema = z.object({ email, code, password });

const AUTH_RATE_LIMIT = {
  rateLimit: { max: () => authRateLimitSettings.max, timeWindow: '1 minute' },
};

/** Cadastro self-service, verificação de e-mail e troca de senha (todas públicas, com limite por IP). */
@Controller('auth')
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Public()
  @Post('signup')
  @HttpCode(202)
  @RouteConfig(AUTH_RATE_LIMIT)
  async signup(
    @Body(new ZodPipe(signupSchema)) body: z.infer<typeof signupSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    await this.accounts.signup(body, ctx);
    return { ok: true };
  }

  @Public()
  @Post('verify-email')
  @HttpCode(200)
  @RouteConfig(AUTH_RATE_LIMIT)
  async verifyEmail(
    @Body(new ZodPipe(verifySchema)) body: z.infer<typeof verifySchema>,
    @Ctx() ctx: RequestContext,
  ) {
    await this.accounts.verifyEmail(body.email, body.code, ctx);
    return { ok: true };
  }

  @Public()
  @Post('verify-email/resend')
  @HttpCode(202)
  @RouteConfig(AUTH_RATE_LIMIT)
  async resend(@Body(new ZodPipe(emailSchema)) body: z.infer<typeof emailSchema>) {
    await this.accounts.resendVerification(body.email);
    return { ok: true };
  }

  @Public()
  @Post('password/forgot')
  @HttpCode(202)
  @RouteConfig(AUTH_RATE_LIMIT)
  async forgot(@Body(new ZodPipe(emailSchema)) body: z.infer<typeof emailSchema>) {
    await this.accounts.forgotPassword(body.email);
    return { ok: true };
  }

  @Public()
  @Post('password/reset')
  @HttpCode(200)
  @RouteConfig(AUTH_RATE_LIMIT)
  async reset(
    @Body(new ZodPipe(resetSchema)) body: z.infer<typeof resetSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    await this.accounts.resetPassword(body.email, body.code, body.password, ctx);
    return { ok: true };
  }
}

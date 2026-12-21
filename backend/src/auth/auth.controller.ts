import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { IsString, Length, MaxLength } from 'class-validator';
import { AuthService } from './auth.service';
import { clientIp, sessionCookie, type RequestInfo } from './auth-http';
import type { SessionRequest } from './sessions.service';
import { AllowPasswordChange, Public, Roles } from './roles.decorator';

class LoginInput {
  @IsString({ message: 'Tên đăng nhập phải là chuỗi ký tự.' })
  @Length(1, 64, { message: 'Tên đăng nhập phải có từ 1 đến 64 ký tự.' })
  username!: string;

  @IsString({ message: 'Mật khẩu phải là chuỗi ký tự.' })
  @MaxLength(16384, { message: 'Mật khẩu quá dài.' })
  password!: string;
}

class ChangePasswordInput {
  @IsString({ message: 'Mật khẩu hiện tại phải là chuỗi ký tự.' })
  @MaxLength(16384, { message: 'Mật khẩu hiện tại quá dài.' })
  current_password!: string;

  @IsString({ message: 'Mật khẩu mới phải là chuỗi ký tự.' })
  @MaxLength(16384, { message: 'Mật khẩu mới quá dài.' })
  new_password!: string;
}

type ResponseHeaders = { setHeader(name: string, value: string): void };

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @Public()
  @HttpCode(200)
  async login(@Body() input: LoginInput, @Req() request: RequestInfo, @Res({ passthrough: true }) response: ResponseHeaders) {
    const { token, user, expires_at } = await this.auth.login(input.username, input.password, clientIp(request), request.headers['user-agent']);
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Set-Cookie', sessionCookie(token, Math.max(0, Math.ceil((expires_at.getTime() - Date.now()) / 1000))));
    return { user, expires_at };
  }

  @Post('logout')
  @Roles('viewer')
  @AllowPasswordChange()
  @HttpCode(204)
  async logout(@Req() request: SessionRequest, @Res({ passthrough: true }) response: ResponseHeaders) {
    await this.auth.logout(request.session, clientIp(request));
    response.setHeader('Set-Cookie', sessionCookie('', 0));
  }

  @Get('me')
  @Roles('viewer')
  @AllowPasswordChange()
  me(@Req() request: SessionRequest, @Res({ passthrough: true }) response: ResponseHeaders) {
    response.setHeader('Cache-Control', 'no-store');
    const { user, expires_at } = request.session;
    return { user, expires_at };
  }

  @Post('change-password')
  @Roles('viewer')
  @AllowPasswordChange()
  @HttpCode(204)
  change(@Body() input: ChangePasswordInput, @Req() request: SessionRequest) {
    return this.auth.changePassword(request.session, input.current_password, input.new_password, clientIp(request));
  }

  @Get('verify')
  @Roles('viewer')
  @HttpCode(204)
  verify() {}
}

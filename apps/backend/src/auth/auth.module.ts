import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { SessionGuard } from './session.guard';
import { GoogleAuthController } from './google.controller';
import { GoogleAuthService } from './google.service';

@Module({
  controllers: [AuthController, GoogleAuthController],
  providers: [
    AuthService,
    SessionGuard,
    // Built by hand: its optional settings and gateway are not injectables.
    { provide: GoogleAuthService, useFactory: (auth: AuthService) => new GoogleAuthService(auth), inject: [AuthService] },
  ],
  exports: [AuthService, SessionGuard],
})
export class AuthModule {}

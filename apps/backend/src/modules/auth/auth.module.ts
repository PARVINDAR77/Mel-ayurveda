import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const isProduction = config.get<string>('NODE_ENV') === 'production';
        const secret = config.get<string>('JWT_ACCESS_SECRET');
        const isWeakOrDefault =
          !secret ||
          secret.length < 32 ||
          secret.includes('dev_jwt_access_secret') ||
          secret.includes('GENERATE_PRODUCTION_JWT') ||
          secret === 'melayurveda_jwt_access_secret_production_key_2026_xyz';
        if (isProduction && isWeakOrDefault) {
          throw new Error(
            'FATAL SECURITY MISCONFIGURATION: JWT_ACCESS_SECRET must be a unique >=32-character secret in production.',
          );
        }
        return {
          secret: secret || 'dev_jwt_access_secret_key_melayurveda_2026_super_secure',
          signOptions: {
            expiresIn: config.get<string>('JWT_ACCESS_EXPIRATION', '15m'),
          },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, JwtAuthGuard],
  exports: [AuthService, JwtAuthGuard, PassportModule],
})
export class AuthModule {}

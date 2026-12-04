import { Module } from '@nestjs/common';
import { DocsController, DocsPublicController } from './docs.controller';
import { DocsService } from './docs.service';
import { AuthModule } from '../auth/auth.module';
import { WorkspaceModule } from '../workspace/workspace.module';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [AuthModule, WorkspaceModule, AuditModule],
  controllers: [DocsController, DocsPublicController],
  providers: [DocsService],
})
export class DocsModule {}

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { prisma, TeamRole } from '@volt/db';
import { z } from 'zod';

import { SessionGuard } from '../auth/session.guard';
import { CurrentUser, type RequestUser } from '../common/decorators/current-user.decorator';
import { ZodValidationPipe } from '../common/pipes/zod.pipe';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app.error';
import { EntitlementService } from '../entitlements/entitlement.service';
import { CompanyService } from './company.service';

const Name = z.string().trim().min(1).max(120);
export const CreateCompanyInput = z.object({ name: Name });
export const RenameInput = z.object({ name: Name });
export const CompanyInviteBody = z.object({
  email: z.string().trim().email(),
  orgRole: z.enum(['MEMBER', 'ADMIN']).optional(),
  teamId: z.string().uuid().optional(),
  teamRole: z.enum(['EDITOR', 'VIEWER']).optional(),
});
export const SetOrgRoleInput = z.object({ role: z.enum(['MEMBER', 'ADMIN']) });
export const TransferInput = z.object({ newOwnerId: z.string().uuid() });
export const AddTeamMemberInput = z.object({
  userId: z.string().uuid(),
  role: z.enum(['OWNER', 'EDITOR', 'VIEWER']).default('EDITOR'),
});

/** F8-01/F8-05/F8-09 company endpoints (web account area). */
@Controller()
@UseGuards(SessionGuard)
export class CompanyController {
  constructor(
    private readonly companies: CompanyService,
    private readonly audit: AuditService,
    private readonly entitlements: EntitlementService,
  ) {}

  @Get('me/account')
  account(@CurrentUser() user: RequestUser) {
    return this.companies.account(user);
  }

  @Post('orgs')
  create(@CurrentUser() user: RequestUser, @Body(new ZodValidationPipe(CreateCompanyInput)) body: { name: string }) {
    return this.companies.create(user.id, body.name);
  }

  // Invite links carry a 32-char code, not a uuid, so they live outside /orgs/:id.
  @Get('org-invites/:code')
  previewInvite(@CurrentUser() user: RequestUser, @Param('code') code: string) {
    return this.companies.previewInvite(user.id, code, user.email);
  }

  @Post('org-invites/:code/accept')
  @HttpCode(200)
  acceptInvite(@CurrentUser() user: RequestUser, @Param('code') code: string) {
    return this.companies.acceptInvite(user.id, code, user.email);
  }

  @Get('orgs/:id')
  overview(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.companies.overview(user.id, id);
  }

  @Patch('orgs/:id')
  rename(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(RenameInput)) body: { name: string },
  ) {
    return this.companies.rename(user.id, id, body.name);
  }

  @Delete('orgs/:id')
  @HttpCode(204)
  remove(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.companies.remove(user.id, id);
  }

  @Post('orgs/:id/transfer-ownership')
  @HttpCode(204)
  transfer(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(TransferInput)) body: { newOwnerId: string },
  ) {
    return this.companies.transferOwnership(user.id, id, body.newOwnerId);
  }

  @Post('orgs/:id/leave')
  @HttpCode(204)
  leave(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.companies.leave(user.id, id);
  }

  @Get('orgs/:id/members')
  members(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Query('cursor') cursor?: string) {
    return this.companies.members(user.id, id, cursor);
  }

  @Patch('orgs/:id/members/:userId')
  setRole(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body(new ZodValidationPipe(SetOrgRoleInput)) body: { role: 'MEMBER' | 'ADMIN' },
  ) {
    return this.companies.setRole(user.id, id, userId, body.role);
  }

  @Delete('orgs/:id/members/:userId')
  @HttpCode(204)
  removeMember(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.companies.removeMember(user.id, id, userId);
  }

  @Get('orgs/:id/invites')
  invites(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Query('cursor') cursor?: string) {
    return this.companies.invites(user.id, id, cursor);
  }

  @Post('orgs/:id/invites')
  invite(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(CompanyInviteBody)) body: z.infer<typeof CompanyInviteBody>,
  ) {
    return this.companies.invite(user.id, id, body);
  }

  @Post('orgs/:id/invites/:inviteId/resend')
  @HttpCode(200)
  resend(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('inviteId', ParseUUIDPipe) inviteId: string,
  ) {
    return this.companies.resendInvite(user.id, id, inviteId);
  }

  @Delete('orgs/:id/invites/:inviteId')
  @HttpCode(204)
  revoke(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('inviteId', ParseUUIDPipe) inviteId: string,
  ) {
    return this.companies.revokeInvite(user.id, id, inviteId);
  }

  @Get('orgs/:id/teams')
  teams(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.companies.teams(user.id, id);
  }

  @Post('orgs/:id/teams')
  createTeam(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(CreateCompanyInput)) body: { name: string },
  ) {
    return this.companies.createTeam(user.id, id, body.name);
  }

  @Get('orgs/:id/teams/:teamId')
  teamDetail(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('teamId', ParseUUIDPipe) teamId: string,
  ) {
    return this.companies.teamDetail(user.id, id, teamId);
  }

  @Patch('orgs/:id/teams/:teamId')
  renameTeam(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('teamId', ParseUUIDPipe) teamId: string,
    @Body(new ZodValidationPipe(RenameInput)) body: { name: string },
  ) {
    return this.companies.renameTeam(user.id, id, teamId, body.name);
  }

  @Delete('orgs/:id/teams/:teamId')
  @HttpCode(204)
  deleteTeam(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('teamId', ParseUUIDPipe) teamId: string,
  ) {
    return this.companies.deleteTeam(user.id, id, teamId);
  }

  @Post('orgs/:id/teams/:teamId/members')
  addTeamMember(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('teamId', ParseUUIDPipe) teamId: string,
    @Body(new ZodValidationPipe(AddTeamMemberInput)) body: z.infer<typeof AddTeamMemberInput>,
  ) {
    return this.companies.addTeamMember(user.id, id, teamId, body.userId, body.role as TeamRole);
  }

  @Delete('orgs/:id/teams/:teamId/members/:userId')
  @HttpCode(204)
  removeTeamMember(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('teamId', ParseUUIDPipe) teamId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.companies.removeTeamMember(user.id, id, teamId, userId);
  }

  /** F8-08: owners and admins, only on a plan with the audit log; 50 per page. */
  @Get('orgs/:id/audit-log')
  async auditLog(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Query('cursor') cursor?: string) {
    await this.companies.assertRole(user.id, id, ['OWNER', 'ADMIN']);
    if (!this.entitlements.hasFeature(await this.entitlements.forOrg(prisma, id), 'auditLog')) {
      throw new AppError('PLAN_FEATURE_UNAVAILABLE', 403);
    }
    return this.audit.listOrg(id, cursor);
  }
}

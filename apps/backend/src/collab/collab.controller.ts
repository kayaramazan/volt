import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { CreateCommentInput, EditCommentInput, ListCommentsInput } from '@volt/shared';
import { z } from 'zod';

import { CollabService } from './collab.service';
import { SessionGuard } from '../auth/session.guard';
import { CurrentUser, type RequestUser } from '../common/decorators/current-user.decorator';
import { Validate422 } from './validate422.pipe';

/** F5-01 comments. Authorization is in CollabService (role, plan, author checks). */
@Controller('collab')
@UseGuards(SessionGuard)
export class CollabController {
  constructor(private readonly collab: CollabService) {}

  @Get('comments')
  list(
    @CurrentUser() user: RequestUser,
    @Query(new Validate422(ListCommentsInput)) q: ListCommentsInput,
  ) {
    return this.collab.list(user.id, q);
  }

  @Post('comments')
  create(
    @CurrentUser() user: RequestUser,
    @Body(new Validate422(CreateCommentInput)) input: CreateCommentInput,
  ) {
    return this.collab.create(user.id, input);
  }

  @Patch('comments/:id')
  edit(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new Validate422(EditCommentInput)) input: EditCommentInput,
  ) {
    return this.collab.edit(user.id, id, input.body);
  }

  @Delete('comments/:id')
  @HttpCode(204)
  remove(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.collab.remove(user.id, id);
  }

  @Get('members')
  members(
    @CurrentUser() user: RequestUser,
    @Query(new Validate422(z.object({ workspaceId: z.string().uuid() }))) q: { workspaceId: string },
  ) {
    return this.collab.members(user.id, q.workspaceId);
  }
}

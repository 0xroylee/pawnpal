import type { FriendFaultReason } from "../../shared/friends/types.ts";

export class FriendFault extends Error {
  readonly status: 400 | 403 | 404 | 409 | 422 | 429 | 503;
  readonly reason: FriendFaultReason;

  constructor(status: FriendFault["status"], reason: FriendFaultReason) {
    super(reason);
    this.status = status;
    this.reason = reason;
  }
}

// Queue of RFP invitation emails (P1.4): one job per invitation, run by the worker process
// (workers/sendInvitation.js). Opened on the first send (queue/lazyQueue.js).
const { lazyQueue } = require('./lazyQueue');

const { get: invitationQueue, close: closeInvitationQueue } = lazyQueue('rfp-invitations');

// The invitation's status ('queued') is what makes a job send; a duplicate job finds it
// already handled and does nothing. Temporary SMTP failures are retried with backoff.
async function queueInvitations(invitationIds) {
  const now = Date.now();
  await invitationQueue().addBulk(
    invitationIds.map((id) => ({
      name: 'rfp-invitation',
      data: { invitation_id: id },
      opts: {
        jobId: `rfp-invitation-${id}-${now}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 10_000 },
        removeOnComplete: true,
        removeOnFail: { age: 7 * 24 * 60 * 60 },
      },
    }))
  );
}

module.exports = { invitationQueue, queueInvitations, closeInvitationQueue };

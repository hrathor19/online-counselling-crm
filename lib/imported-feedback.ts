import type { Prisma } from '@prisma/client';

/**
 * Feedback written by Import Historical Leads carries this remark.
 *
 * Such rows are history brought over from earlier records, not calls made in
 * this CRM, and they are stored under whoever ran the import (there is no
 * agent on file for them). Anything that ranks or credits people for their
 * calls must leave them out, or the importer tops every leaderboard.
 */
export const IMPORT_REMARK = 'Imported from previous records';

/**
 * `where` fragment for LeadFeedback that drops imported rows. Remarks are
 * optional, and `not` alone would also drop every feedback with no remark
 * (SQL `NULL <> x` is not true), so those are kept explicitly.
 */
export const excludeImportedFeedback: Prisma.LeadFeedbackWhereInput = {
  OR: [{ remarks: null }, { remarks: { not: IMPORT_REMARK } }],
};

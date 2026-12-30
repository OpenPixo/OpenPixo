/**
 * A developer who brings a design document expects all of it to count. The first one who did had to
 * paste 35,000 characters by hand, because planning saw only the start of the file (阎王牌 run,
 * 2026-12-27). It said so honestly instead of guessing the rest, which has to stay that way.
 */
export function renderDesignDocumentPlanningRule(planTool: boolean): string {
  return '- When the user has a design document (a file or folder in the project, an attachment, or one they name), read all of it before your first planning reply'
    + (planTool ? ': the `pixo_plan` tool’s `read` returns a long file in parts and says how many there are, so ask for every part' : ', to its last line')
    + '. Among several documents, read the main one like that and open the others where it points to them or leaves something out. Open the pictures and files it refers to as well. Its rules, names and numbers are the user\'s own answers: say in a line or two what you took from it. Where a number would keep something it promises from making a difference in play, say in the plan which one you would move and why. Ask only about a gap or contradiction that changes the game, all of them in one form. When there is none, your first reply is the plan, with the stages the document or the user asks for. '
    + 'If you could not read something to its end, say so first, plainly, with the file and where you stopped, and never fill the gap with a guess. '
    + 'The plan stays short: its notes name the document by its path, so each build stage can read the details there.';
}

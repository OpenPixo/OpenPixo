// The `<question-form>` parser and answer formatter live in
// `packages/contracts/src/artifacts/question-form.ts`, so the `pixo` CLI reads and
// answers forms exactly as the chat renders them. Keep this app-local import path stable.
export {
  containsQuestionFormAsk,
  containsUnrenderableQuestionForm,
  couldCompleteAsQuestionFormBody,
  findFirstQuestionForm,
  formAnswersDisplayBody,
  formatFormAnswers,
  formOptionLabelForValue,
  formOptionValueForLabel,
  hasUnterminatedQuestionForm,
  isFormAnswersMessage,
  keepLastQuestionForms,
  normalizeHexColor,
  parseFormAnswersHeader,
  parsePartialQuestionForm,
  readQuestionFormPayloadAt,
  splitOnQuestionForms,
  stripTrailingOpenQuestionForm,
  type DirectionCard,
  type FormOption,
  type FormQuestion,
  type FormSegment,
  type QuestionForm,
  type QuestionType,
} from '@openpixo/contracts';

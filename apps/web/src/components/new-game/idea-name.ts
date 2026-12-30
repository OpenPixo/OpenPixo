/**
 * What a new game is called in the app while nobody has chosen a title: the heart of the user's own first
 * sentence. Every untitled game used to be "my-game", so after two of them nobody could tell them apart.
 * Only the label: the folder keeps its plain name, and the agent is not told that the user picked a title.
 * Empty when the sentence says nothing of its own, or only points at an attached design.
 */
const MAX_CHINESE = 14;
const MAX_LATIN = 36;

const CHINESE_LEAD = /^(?:你好[,，]?)?(?:请|麻烦)?(?:你)?(?:帮我|给我|帮忙|为我)?(?:我)?(?:们)?(?:想要|想|要|打算|希望|需要)?(?:你)?(?:帮我|给我)?(?:设计|制作|开发|生成|创建|写|做|来|要|玩|弄)?(?:出)?(?:一个|一款|一部|个|款)?(?:关于|有关)?/u;
const CHINESE_END = /(?:的)?(?:小|迷你)?游戏$/u;
const LATIN_LEAD = /^(?:(?:hi|hello|please)[, ]+)*(?:(?:can|could|would) you (?:please )?)?(?:(?:i|we)(?:'d| would|'m| am)? ?(?:want|like|need|love|looking for)(?: to (?:make|build|create|play|have|design))? )?(?:(?:make|build|create|design|give)(?: me| us)? )?(?:an?|the|my|our|some)? ?/iu;
const LATIN_ABOUT = /^(?:(?:small|little|simple|short|tiny|2d|3d) )*(?:game|one) (?:about|where|with|in which|of) (?:an? |the |you )?/iu;
/** A sentence that is about the attachment, not about the game. */
const POINTS_ELSEWHERE = /(?:附件|文档|文件|设计稿|参考图|这张图|图片|design doc|document|attached|attachment|\.md\b|\.docx?\b|\.pdf\b|https?:)/iu;
const LOOSE_END = /[\s,，、:：;；-]+(?:(?:and|or|of|with|the|an?|in|on|to|for|that|where|who)\s*)*$/iu;

export function nameFromIdea(idea: string): string {
  const first = idea.trim().split(/[\n。！!？?；;]|\.(?:\s|$)/u)[0]!.trim();
  if (!first || POINTS_ELSEWHERE.test(first)) return '';
  const chinese = /\p{Script=Han}/u.test(first);
  let name = chinese
    ? first.split(/[,，:：]/u)[0]!.replace(CHINESE_LEAD, '').replace(CHINESE_END, '').replace(/的$/u, '')
    : first.replace(LATIN_LEAD, '').replace(LATIN_ABOUT, '');
  const max = chinese ? MAX_CHINESE : MAX_LATIN;
  if ([...name].length > max) {
    const short = [...name].slice(0, max).join('');
    // English stops at a word. Chinese has none to stop at.
    name = chinese ? short : short.slice(0, Math.max(short.lastIndexOf(' '), 1));
  }
  name = name.replace(chinese ? /[\s,，、:：;；-]+$/u : LOOSE_END, '').trim();
  if ([...name].length < 2 || /^(?:小|迷你)?(?:游戏|games?)$/iu.test(name)) return '';
  return chinese ? name : name[0]!.toUpperCase() + name.slice(1);
}

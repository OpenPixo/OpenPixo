// Whether the user's own words ask for a 3D game. It only chooses between a 2D
// and a 3D starter while no view and no look has, and never picks a genre kit.
// 2D is the default, so anything short of clear wording is a no.

/** 2D, 2.5D, 3D, 三维, first-person, 第三人称. Not dice ("3d6"), "3 days" or HD-2D. */
const VIEW_WORDS = /(?<![\w.]|hd[ -]?)(?:2\.5|[23])[ -]?d(?![a-z0-9])|[二三]维|(?:first|third)[ -]person|第[一三]人称/giu;

/** The words just before a view word that take it back: "not in", "doesn't have to be", "can't run", 不想做成, 跑不动. */
const NEGATED = new RegExp([
  String.raw`(?:\b(?:not|no|non|never|without|avoid|skip|hate|nor|nothing|cannot|dont|cant|doesnt)|n['’]t|\binstead of|\brather than)[\s-]+(?:(?:a|an|any|the|in|be made|be|to|it|this|use|using|want|need|have|make|do|run|handle|play|like|necessarily|real|true|full|fully|really|actually|for|go|as|is)[\s-]+)*$`,
  String.raw`\b(?:no|without)\s+(?:any\s+)?(?:fancy|complex|complicated|heavy)\s+$`,
  String.raw`\btoo\s+\w+\s+for\s+(?:an?\s+|any\s+)?$`,
  String.raw`\b(?:not|no|without|dont)\b.*\s(?:or|nor)\s+$|n['’]t\b.*\s(?:or|nor)\s+$`,
  String.raw`(?:不|(?<![特分区级类个])别|勿|无需|(?<!有)没有|没必要|而非|并非|非|拒绝|避免|讨厌)(?:一定|考虑|打算|喜欢|要|想|做|用|是|需|必|搞|弄|成|任何|真正?|全|纯|很|太|有|一?[个款]|它|再|会|懂|立体|的)*\s*$`,
  String.raw`[跑带玩做用]不[动了起着]\s*$`,
  String.raw`不[要想用做是].*(?:和|或者?|跟|、)\s*$`,
].join('|'), 'iu');
/** "not 2D or 3D": the second one is taken back with the first. */
const JOINED = /^\s*(?:or|nor|and|或者?|和|跟|、|\/)\s*$/iu;
/** "3D isn't needed", "3D is too hard", 3D 就不用了, 3D 太难. Not 3D 不要太复杂, which still wants it. */
const NEGATED_AFTER = /^\s+(?:is not|isn['’]t|not)\s+(?:needed|necessary|required|wanted)|^(?:\s+(?:games?|graphics))?\s+(?:is|are|seems?|sounds?|would be)\s+too\s|^\s*(?:游戏|画面)?[就都的]?\s*(?:(?:不需?要|不用|不做|不行|没必要)[了的吧]?\s*(?:$|[,.;!?，。；！？\n])|算了|太[难复麻])/iu;

/** 3D as a picture or a thing, not as the game: "fake 3D", "3D-looking art", 3D 打印. */
const ONLY_LOOKS_3D_BEFORE = /(?:\b(?:fake|faux|pseudo|quasi|pre-?rendered|(?:looks?|feels?)(?:\s+like(?:\s+an?)?)?)|[伪假仿类]|看(?:起来|上去|着)像?)[\s-]*$/iu;
const ONLY_LOOKS_3D_AFTER = /^-(?:like|ish|looking)\b|^\s+(?:looking|effects?|sprites?|print\w*|glasses|audio|sounds?|modell?ing)\b|^\s*(?:效果|音效|打印|眼镜|质?感|建模|一样)/iu;

/** The view word names the game or its world: "3D exploration game", "a real 3D world". */
const NAMES_THE_GAME = /^[\s-]*(?:[a-z'’-]+\s+){0,2}(?:games?|platformer|shooter|adventure|exploration|rpg|racer|racing|puzzler?|roguelike|metroidvania|fighter|brawler|sim|simulator|builder|world|environment|space|scenes?)\b|^[^，。！？；、,.!?;\n]{0,6}?(?:游戏|世界|场景|空间|环境|视角|冒险|探索|射击|动作|赛车|跑酷|横版)/iu;
const REAL_3D = /(?:\b(?:real|true|full|fully|proper)|\b(?:world|scenes?|environment|levels?)\s+(?:is|are)(?:\s+in)?|真|真正的|全|纯|(?:世界|场景|环境|空间|关卡)[都要]?是)[\s-]*$/iu;

/** First or third person as a camera, not as a way to tell a story. */
const CAMERA_AFTER = /^\s+(?:view|camera|perspective|shooter|game|action|adventure|horror|exploration|puzzle|rpg|survival)\b/iu;
const NARRATED = /^[\s-]*(?:narrat\w*|stor(?:y|ies)\b(?!-)|text|diary|prose|writing|voice)|^\s*[的来去]?(?:叙述|叙事|口吻|讲|写(?!实)|日记|独白|文字|故事|小说|剧情小说)/iu;
const NARRATED_BEFORE = /\b(?:told|tells?|writ\w+|wrote|narrat\w+|speaks?|spoken|stor(?:y|ies))\s+in\s+$/iu;
const NO_3D_CAMERA = /visual novel|text adventure|interactive fiction|side[ -]?scroll|视觉小说|文字冒险|互动小说|文字游戏|横版/iu;

const CLAUSE_END = /[,.;:!?，。；：！？\n]/u;

/** Whether `text` clearly asks for a 3D game. A 2D mention wins unless only the 3D one names the game or its world. */
export function asksFor3d(text: string): boolean {
  const words = [...text.matchAll(VIEW_WORDS)];
  // 0: not asked for, 1: mentioned, 2: it is what the game or its world is.
  let flat = 0;
  let deep = 0;
  let takenBack = false;
  words.forEach((word, index) => {
    const start = word.index;
    const end = start + word[0].length;
    const previous = words[index - 1];
    const lead = text.slice(Math.max(previous ? previous.index + previous[0].length : 0, start - 80), start);
    const before = lead.split(CLAUSE_END).at(-1)!;
    const after = text.slice(end, Math.min(words[index + 1]?.index ?? text.length, end + 60));
    takenBack = NEGATED.test(before) || NEGATED_AFTER.test(after) || (takenBack && JOINED.test(lead));
    if (takenBack) return;
    const said = word[0].toLowerCase();
    if (/person|人称/u.test(said)) {
      const camera = !said.includes(' ') || CAMERA_AFTER.test(after) || /\bin\s+$/iu.test(before);
      if (camera && !NARRATED.test(after) && !NARRATED_BEFORE.test(before) && !NO_3D_CAMERA.test(text)) deep = Math.max(deep, 1);
    } else if (/^3|三/u.test(said)) {
      if (ONLY_LOOKS_3D_BEFORE.test(before) || ONLY_LOOKS_3D_AFTER.test(after)) return;
      deep = Math.max(deep, REAL_3D.test(before) || NAMES_THE_GAME.test(after) ? 2 : 1);
    } else if (!said.startsWith('2.5')) {
      flat = Math.max(flat, NAMES_THE_GAME.test(after) ? 2 : 1);
    }
  });
  return deep > flat;
}

const ENGINE_WORDS = /\bgodot|\bphaser(?![a-z]|\s+(?:gun|rifle|pistol|cannon|beam|bank|blast|fire|weapon|shot|bolt)s?\b)|\bthree\.?js\b/giu;
/** "Port my old Godot game to the browser" names the engine the game comes from. */
const COMES_FROM = /\b(?:old|existing)\s+$|\bfrom\s+(?:my\s+|a\s+|the\s+)?$|\bport(?:ing|ed)?\s+(?:my|a|the|this|an)\s+$/iu;

/** The engine `text` asks for by name ("用 Godot 4 做"), or null: none, more than one, or only one it rules out. */
export function engineAskedFor(text: string): 'godot' | 'phaser' | 'threejs' | null {
  const asked = new Set<'godot' | 'phaser' | 'threejs'>();
  for (const word of text.matchAll(ENGINE_WORDS)) {
    const end = word.index + word[0].length;
    const before = text.slice(Math.max(0, word.index - 80), word.index).split(CLAUSE_END).at(-1)!;
    if (NEGATED.test(before) || NEGATED_AFTER.test(text.slice(end, end + 60)) || COMES_FROM.test(before)) continue;
    const said = word[0].toLowerCase();
    asked.add(said === 'godot' || said === 'phaser' ? said : 'threejs');
  }
  return asked.size === 1 ? [...asked][0]! : null;
}

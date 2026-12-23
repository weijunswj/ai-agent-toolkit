'use strict';

// The one reading of what an owner's message says as an answer to a governance question (#1546 rows 187, 188 and 191):
// which answer is left once the words that change nothing about it are gone ("Yes, fix them" is a yes, "1A looks good"
// is 1A), and whether the message says anything more. Every check that takes, asks about or records an answer reads it
// here: toolkit-governance-later-words.cjs in front of each write, toolkit-governance-words.cjs for what is kept.
//
// Only words listed here are ever left out, and only a message with nothing else in it is a plain answer. Beside a yes, a
// phrase it does not know costs one question and never a write, so a new way to say yes is added here, with the phrase in
// its family in the test's table (toolkit-governance-owner-phrases.test.cjs), never in a check of its own.

// A phone's curly apostrophe and a missing one read as the plain one ("don\u2019t", "dont").
const spelled = text => String(text).replace(/[\u2018\u2019\u02bc\u00b4`]/g, '\'').replace(/\b(do|does|did|is|are|was|were|wo|ca|should|would|could)nt\b/gi, '$1n\'t');

// Words that hold something back, and those that may put an answer off or narrow it. The first alone say that a message
// about an app's settings page may mean GitHub's (toolkit-governance-words.cjs): "move the button after the logo" is app talk.
const LEAVES = /\b(?:no|not|never|none|nothing|leave|stop|cancel|keep|hold|wait|undo|revert|skip|without|alone|but|except|only|unless)\b|n't\b/i;
const NARROWS = /\b(?:nope|stay(?:s|ing)?|ignore|avoid|exclude|until|till|instead|rather|later|after|yet|apart from|other than|as (?:it is|they are))\b/i;
const leavesOut = text => LEAVES.test(spelled(text));
const holdsBack = text => leavesOut(text) || NARROWS.test(spelled(text));
// One part of what a question covers, named alone: the owner may mean that part only.
const NAMES_PART = /\b(?:rulesets?|branch (?:protection|rules?)|merge settings?|security settings?|dependabot|secret scanning|push protection|alerts?|workflows?)\b/i;
// A condition, a time, a question or a doubt.
const DEPENDS = /\?|\b(?:if|when|once|before|whether|as soon as|provided|assuming|soon|today|tonight|tomorrow|morning|afternoon|evening|next time|weeks?|weekend|months?|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|maybe|perhaps|probably|might|guess)\b/i;

// The words that change nothing about an answer. Neither end may touch a repository's name (example/ok-repo).
const whole = words => new RegExp(`(?<![\\w/.-])(?:and )?(?:${words})(?![\\w/-]|\\.\\w)`, 'gi');
const COURTESY = whole('please|pls|plz|thanks|thank you|thx|sure|now|at once|option|choice|(?:i\'?ll )?(?:go with|pick|choose|take)');
// The same: how things are, or look. Beside a yes they change nothing, and they are never a yes alone ("it's fine now").
const STATES = whole("(?:(?:it|that|this)(?:'s| is)? )?(?:all )?(?:(?:looks?|sounds?) )?(?:good|great|perfect|fine|right|correct|ok(?:ay)?)(?: (?:to|by|with) me)?|(?:it|that|this) works(?: for me)?|(?:to )?all(?: of (?:it|them))?");
const THUMBS_UP = /\u{1F44D}[\u{1F3FB}-\u{1F3FF}]?\ufe0f?/gu;
// The same, where they also say yes.
const IT = '(?:it|them|that|this|these|those|everything|all of (?:it|them)|the (?:fix(?:es)?|changes?))(?: all)?';
const AGREES = whole(`yes+|yep|yeah|yup|yea|ya|y|(?:still )?(?:go ahead|proceed)(?: with ${IT})?|go for it|(?:please |let'?s |just )*(?:do|fix|repair|apply|update|run) (?:${IT}|all)|make the changes?|please do|let'?s go|i agree|agreed|approved|confirm(?:ed)?|definitely|of course|absolutely`);

// { answer, agrees } of the owner's message: `answer` what is left of it without those words, 'yes' where that is
// nothing and they say yes, and `agrees` whether they do.
function plainAnswer(text) {
  const line = spelled(text).replace(/\s+/g, ' '), rest = line.replace(AGREES, ' '), agrees = rest !== line;
  const answer = rest.replace(STATES, ' ').replace(COURTESY, ' ').replace(THUMBS_UP, ' ').replace(/[,;:()"]+|(?<=^|\s)[-\u2013\u2014]+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').replace(/^[ .!]+|[ .!]+$/g, '');
  return { answer: answer || (agrees ? 'yes' : ''), agrees };
}

// Whether the message says more than the answer `reads` takes. Beside a yes to a yes or no question (`yes`) that is anything
// left at all: only a yes in words beside a job of its own ("do it and then carry on with the build") is still a plain one.
// No word that says yes is no yes either, but for an "ok", which is one where the agent read it so. Any other answer
// ("make it 5 lanes") is put in too many ways to know: there it is an answer letter, a yes or a no with words this reading
// does not know, or words that hold something back, name one part of it, or make it depend.
const HOLDS_ANSWER = /(?:^|[\s"'(,.;:])(?:\d{1,2}(?:\.\d{1,2})?[ .:)]*[A-Ea-e]|[A-E]|(?:[Yy][Ee][Ss]|[Yy](?:ep|eah|up|ea)|[Nn][Oo]))(?=$|[\s"'),.;:!?])|^[a-e]\b|\b[a-e][.!?]*$/;
const OK_ALONE = /^(?:ok(?:ay)?|sure|alright)(?:[ ,.!]+(?:ok(?:ay)?|sure|alright|please|pls))*[ .!]*$/i;
const OWN_JOB = /^(?:and|then) (?!.*\b(?:first|settings?|programme file|copies|governance)\b)\w/i;
function saysMore(text, reads, yes = true) {
  const { answer, agrees } = plainAnswer(text), said = spelled(text).trim();
  if (reads(text) || OK_ALONE.test(said)) return false;
  if (!answer) return yes;
  if (reads(answer) || (agrees && reads(answer.replace(/^and /i, '')))) return false;
  const depends = HOLDS_ANSWER.test(said) || holdsBack(said) || NAMES_PART.test(said) || DEPENDS.test(said);
  return depends || ((yes || agrees) && !(agrees && OWN_JOB.test(answer)));
}

// The choices of the questions a card may put for Toolkit. A tap on one is that answer alone; words typed into a card's
// own box are not.
const TAPS = Object.freeze({
  'Still go ahead?': ['Yes', 'No'],
  'Fix the drifted GitHub settings?': ['Yes', 'No'],
  'Bring the programme file up to date?': ['Yes', 'No'],
  'Turn governance off first?': ['Turn off all', 'Choose which', 'Keep all on'],
});
function tapped(text) {
  const [, question, letter, label] = /^"(?:\d\. )?(?:Question: )?([^"]+)": (?:([A-E])\. )?([^;]+)$/.exec(String(text).trim()) || [];
  const at = (Object.hasOwn(TAPS, question) ? TAPS[question] : []).indexOf(label);
  return at >= 0 && [undefined, 'ABC'[at]].includes(letter) ? 'ABC'[at] : null;
}

// A plain answer to a question of Toolkit's (1B, A, no), typed or tapped, or null for any other words.
function answerIn(text) {
  const said = tapped(text) ?? String(text).trim();
  return /^(?:(?:\d{1,2}(?:\.\d{1,2})?[ .:]*)?[a-e]|yes|no)(?:[ ,]+\d{1,2}(?:\.\d{1,2})?[ .:]*[a-e])*[.!]*$|^[ab]\. (?:yes|no)$/i.test(said) ? said : null;
}

module.exports = Object.freeze({ answerIn, leavesOut, plainAnswer, saysMore, spelled });

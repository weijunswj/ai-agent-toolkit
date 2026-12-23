'use strict';

// The one reading of what an owner's message says as an answer to a governance question (#1546 rows 187, 188, 191, 227 and
// 228): which answer is left once the words that change nothing about it are gone ("Yes, fix them" is a yes, "1A looks
// good" is 1A), and whether the message says anything more. Every check that takes, asks about or records an answer reads
// it here: toolkit-governance-later-words.cjs in front of each write, toolkit-governance-words.cjs for what is kept.
//
// The rule is closed: only words listed here are ever left out, and only a message with nothing else in it is an answer.
// Whatever is left over is asked about once and writes nothing, so words that put an answer off, narrow it or ask about it
// need no list of their own: there is always one more way to say "next sprint" or "show me first". A new way to say yes is
// added here, with the phrase in its family in the test's table (toolkit-governance-owner-phrases.test.cjs), never in a
// check of its own.

// A phone's curly apostrophe and a missing one read as the plain one ("don\u2019t", "dont").
const spelled = text => String(text).replace(/[\u2018\u2019\u02bc\u00b4`]/g, '\'').replace(/\b(do|does|did|is|are|was|were|wo|ca|should|would|could)nt\b/gi, '$1n\'t');

// Words that hold something back: a message about an app's settings page that has one may mean GitHub's
// (toolkit-governance-words.cjs).
const LEAVES = /\b(?:no|not|never|none|nothing|leave|stop|cancel|keep|hold|wait|undo|revert|skip|without|alone|but|except|only|unless)\b|n't\b/i;
const leavesOut = text => LEAVES.test(spelled(text));

// The words that change nothing about an answer. Neither end may touch a repository's name (example/ok-repo).
const whole = words => new RegExp(`(?<![\\w/.-])(?:and )?(?:${words})(?![\\w/-]|\\.\\w)`, 'gi');
const ENDS = '(?=[ .!]*$)';
const COURTESY = whole('please|pls|plz|thanks|thank you|thx|sure|(?:right )?now|at once|option|choice|(?:i\'?ll )?(?:go with|pick|choose|take)(?= (?:option |choice )?(?:\\d ?\\.? ?)?[a-e](?![\\w/-]))');
// Going on with the work once it is done: said beside an answer, no part of it. "Go ahead and" with any other job is.
const AFTER = /(?<![\w/.-])(?:(?:and )?then|and) (?:(?:carry on|continue|go on|move on)(?: with (?:the |your )?(?:build|work|task|job|review))?|let me know(?: when (?:it'?s |you'?re )?done)?)(?![\w/-]|\.\w)/gi;
// How things are, or look. Beside a yes they change nothing, and they are never a yes alone ("that's right"). How things
// are now is a remark on them, no part of a yes ("all good now").
const GOOD = 'good|great|perfect|fine|right|correct|ok(?:ay)?|alright';
const STATES = whole(`(?:(?:(?:it|that|this)(?:'?s| is)?|is) )?(?:all )?(?:(?:looks?|sounds?) )?(?:${GOOD})(?: (?:to|by|with) me)?|(?:it|that|this) works(?: for me)?`);
const ALL = whole('(?<!\\boff )(?:to )?all(?: of (?:it|them))?(?! off\\b)');
const OK = /^(?:and )?(?:ok(?:ay)?|alright)$/i;
const state = (said, at, line) => (!OK.test(said) && (/^ now\b/i.test(line.slice(at + said.length)) || /\bnow $/i.test(line.slice(0, at))) ? said : ' ');
const THUMBS_UP = /\u{1F44D}[\u{1F3FB}-\u{1F3FF}]?\ufe0f?/gu;
// The same, where they also say yes.
const IT = '(?:it|them|\'?em|that|this|these|those|everything|all of (?:it|them)|the (?:fix(?:es)?|changes?))(?: all)?';
const YES = 'yes+|yep|yeah|yup|yea|ya|y';
const AGREES = whole(`(?:${YES}),? confirm(?:ed)?${ENDS}|${YES}|(?:still )?(?:go ahead|proceed)(?: with ${IT})?|go for it|(?:please |let'?s |just )*(?:do|apply|run) (?:${IT}|all)|make the changes?|please do|let'?s go|i agree|agreed|approved|i confirm|confirmed|(?:definitely|absolutely)(?! (?:${GOOD})\\b)|of course`);
// Only to a question that offers to fix or update something: "fix it" said to a turn-off card is no yes to it.
const FIXES = whole(`(?:please |let'?s |just )*(?:fix|repair|update) (?:${IT}|all)|fix${ENDS}`);
// Only to a question that marks one choice as its pick.
const PICKS = whole('(?:(?:i\'?ll |let\'?s )?(?:go )?(?:with|pick|choose|take|use) )?(?:(?:your|ur|the) (?:pick|rec(?:ommendation|ommended(?: one)?)?)|rec(?:ommended|ommendation)?)|\\(my pick\\)');
// An answer in other words than its question takes: "go ahead with" what that is about, a number of lanes, and auto-merge.
const NAMED = [
  [/\b(?:go ahead|proceed) with (?:the )?(?:drifted )?(?:github )?settings(?: fix)?\b/gi, 'yes, fix the settings'],
  [/\b(?:go ahead|proceed) with (?:the )?programme file(?: update)?\b/gi, 'yes, update the programme file'],
  [/\b(?:go ahead|proceed) with (?:the )?(?:instruction )?copies(?: cleanup)?\b/gi, 'yes, clean up the copies'],
  [/(?<!\S)(?:(?:make|set|change|use|run) )?(?:(?:(?:it|them|that) (?:to )?)?(\d+)(?: live)? lanes|(?:the )?(?:live )?lanes(?: to)? (\d+))\b/i, 'live lanes $1$2'],
  [/\b(?:enable|switch on) (?=(?:task )?auto[ -]?merge\b)/i, 'turn on '],
  [/\b(?:disable|switch off) (?=(?:task )?auto[ -]?merge\b)/i, 'turn off '],
];

// { answer, agrees } of the owner's message: `answer` what is left of it without those words, 'yes' where that is
// nothing and they say yes, and `agrees` whether they do. `fixes` is whether the question offers to fix or update
// something, and `pick` whether it marks one choice as its pick.
function plainAnswer(text, { fixes = true, pick = false } = {}) {
  const line = NAMED.reduce((said, [named, as]) => said.replace(named, as), spelled(text).replace(/\s+/g, ' ').trim()).replace(AFTER, ' ');
  const rest = [AGREES, ...(fixes ? [FIXES] : []), ...(pick ? [PICKS] : [])].reduce((said, yes) => said.replace(yes, ' '), line), agrees = rest !== line;
  const answer = rest.replace(STATES, state).replace(ALL, ' ').replace(COURTESY, ' ').replace(THUMBS_UP, ' ').replace(/[,;:()"]+|(?<=^|\s)[-\u2013\u2014]+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').replace(/^[ .!]+|[ .!]+$/g, '')
    // "Do it then" is that yes; "do it and then" is not all they meant to say.
    .replace(/(?:^|(?<!\band) )then$/i, '');
  return { answer: answer || (agrees ? 'yes' : ''), agrees };
}

// Whether the message says more than the answer `reads` takes: anything left at all, whatever the answer is. An "ok" is a yes
// where the agent read it as one, and says so beside thanks too where the question marks its pick ("ok thanks").
const OKAY = 'ok(?:ay)?|sure|alright|can', okay = more => new RegExp(`^(?:${OKAY})(?:[ ,.!]+(?:${OKAY}|then|please|pls|plz${more}))*[ .!]*$`, 'i');
const OK_ALONE = okay(''), OK_TO_PICK = okay('|thanks|thank you|thx|(?:that\'?s |sounds |looks )?(?:good|great)');
function saysMore(text, reads, { fixes = true, pick = false } = {}) {
  if (reads(text)) return false;
  if ((pick ? OK_TO_PICK : OK_ALONE).test(spelled(text).trim())) return !reads('yes');
  const { answer, agrees } = plainAnswer(text, { fixes, pick });
  return !answer || !(reads(answer) || (agrees && reads(answer.replace(/^and /i, ''))));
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

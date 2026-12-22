'use strict';

// The one reading of what an owner's message says as an answer to a governance question (#1546 rows 187, 188 and 191):
// which answer is left once the words that change nothing about it are gone ("Yes, fix them" is a yes, "1A looks good"
// is 1A), and whether the message says anything more. Every check that takes, asks about or records an answer reads it
// here: toolkit-governance-later-words.cjs in front of each write, toolkit-governance-words.cjs for what is kept.
//
// Only words listed here are ever left out, and only a message with nothing else in it is a plain answer. A phrase it
// does not know costs one question and never a write, so a new way to say yes is added here, with the phrase in the
// test's table (toolkit-governance-owner-phrases.test.cjs), never in a check of its own.

// A phone's curly apostrophe and a missing one read as the plain one ("don\u2019t", "dont").
const spelled = text => String(text).replace(/[\u2018\u2019\u02bc\u00b4`]/g, '\'').replace(/\b(do|does|did|is|are|was|were|wo|ca|should|would|could)nt\b/gi, '$1n\'t');

// Words that may hold something back or put it off.
const HOLDS = /\b(?:no|not|never|none|nothing|nope|leave|stay(?:s|ing)?|stop|cancel|keep|hold|wait|undo|revert|skip|ignore|avoid|exclude|without|alone|but|except|only|unless|until|till|instead|rather|later|after|yet|apart from|other than|as (?:it is|they are))\b|n't\b/i;
const holdsBack = text => HOLDS.test(spelled(text));
// One part of what a question covers, named alone: the owner may mean that part only.
const NAMES_PART = /\b(?:rulesets?|branch (?:protection|rules?)|merge settings?|security settings?|dependabot|secret scanning|push protection|alerts?|workflows?)\b/i;

// The words that change nothing about an answer. Neither end may touch a repository's name (example/ok-repo).
const whole = words => new RegExp(`(?<![\\w/.-])(?:and )?(?:${words})(?![\\w/-]|\\.\\w)`, 'gi');
const COURTESY = whole('please|pls|plz|thanks|thank you|thx|ok(?:ay)?|sure|great|perfect|now|option|choice|(?:i\'?ll )?(?:go with|pick|choose|take)');
// The same, where they also say yes.
const IT = '(?:it|them|that|this|these|those)(?: all)?';
const AGREES = whole(`yes|yep|yeah|yup|yea|y|(?:still )?go ahead(?: with ${IT})?|go for it|(?:just )?(?:do|fix|repair|apply|update|run) ${IT}|(?:(?:it|that|this)(?:'s| is)? |that's )?(?:looks?|sounds?|all)? ?(?:good|fine|right|correct)(?: (?:to|by|with) me)?|agreed|definitely|of course|absolutely`);

// { answer, agrees } of the owner's message: `answer` what is left of it without those words, 'yes' where that is
// nothing and they say yes, and `agrees` whether they do.
function plainAnswer(text) {
  const line = spelled(text).replace(/\s+/g, ' '), rest = line.replace(AGREES, ' '), agrees = rest !== line;
  const answer = rest.replace(COURTESY, ' ').replace(/[,;:()"]+|(?<=^|\s)[-\u2013\u2014]+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').replace(/^[ .!]+|[ .!]+$/g, '');
  return { answer: answer || (agrees ? 'yes' : ''), agrees };
}

// Whether the message says more than the answer `reads` takes: that answer, or a yes or no, with words this reading does
// not know, words that may hold something back, or one part of it named. Anything else in the owner's own words ("repair
// them and carry on with the build") is the agent's to read.
const HOLDS_ANSWER = /(?:^|[\s"'(,.;:])(?:\d{1,2}(?:\.\d{1,2})?[ .:)]*[A-Ea-e]|[A-E]|(?:[Yy][Ee][Ss]|[Yy](?:ep|eah|up|ea)|[Nn][Oo]))(?=$|[\s"'),.;:!?])|^[a-e]\b|\b[a-e][.!?]*$/;
function saysMore(text, reads) {
  if (reads(text)) return false;
  const { answer } = plainAnswer(text);
  return Boolean(answer) && !reads(answer) && (HOLDS_ANSWER.test(spelled(text).trim()) || holdsBack(text) || NAMES_PART.test(text));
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

module.exports = Object.freeze({ answerIn, holdsBack, plainAnswer, saysMore, spelled });

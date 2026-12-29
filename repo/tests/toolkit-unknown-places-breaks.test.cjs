'use strict';

// The break list of the reader of places that nobody can know (toolkit-unknown-places.cjs, toolkit-line-order.cjs), and how
// long it takes to read a long line. BREAKS has, for every place in the two that lets a line through, skips something or takes
// two things as one, lines that meet its condition as coded and must still be refused: a plain one, one with a second command
// behind it, one with a second of its kind, and one where a value or file cannot be read. TWINS are harmless and run.

const assert = require('node:assert/strict');
const { execFile, spawnSync } = require('node:child_process');
const test = require('node:test');
const { promisify } = require('node:util');

const { computer } = require('./support/toolkit-folder-computer.cjs');
const hostile = require('./support/hostile-inputs.cjs');

// Only on Windows does a step up out of any folder in the root have two readings.
const ROOT = process.platform === 'win32' ? '-' : '+';
const many = (length, item) => Array.from({ length }, (_, at) => item(at)).join(' ');
const deep = names => 'a/'.repeat(names);
const NO_BREAK_SPACE = String.fromCodePoint(0xa0);
// By place: [line, the answer before the change that brought it, today's where it is not a refusal]. `-` is refused, `+` runs.
const BREAKS = {
  'an `&` that belongs to a redirection': [
    ['D={work}& >x; cd $D', '+'],
    ['ls; D={work}& >x; cd $D && ls', '+'],
    ['D={work}& >x; E=1 2>&1; cd $D', '+'],
    ['D={work}& >"$(cat x)"; cd $D', '+'],
  ],
  'a `)` that ends a pattern of a case': [
    ['case $1 in (a) D={work};; esac; cd $D', '+'],
    ['ls; case $1 in a) :;; b) D={work};; esac; cd $D; ls', '+'],
    ['case $1 in a) case b in c) D={work};; esac;; esac; cd $D', '+'],
    ['case "$(cat x)" in (a) D={work};; esac; cd $D', '+'],
  ],
  'a line break behind `&&`': [
    [`false &&\nD={work}; cd $D`, '+'],
    [`ls; false &&\n\nD={work}; cd $D; ls`, '+'],
    [`false &&\nfalse &&\nD={work}; cd $D`, '+'],
    [`grep -q a "$(cat x)" &&\nD={work}\ncd $D`, '+'],
  ],
  'commands of one script': [
    ["bash -c 'false && D={work}; cd $D'", '+'],
    ["bash -c 'ls; (D={work}); cd $D'; ls", '+'],
    [`bash -c "bash -c 'false && D={work}; cd \\$D'"`, '+'],
    ["bash -c 'D=$(cat x); cd $D'", '-'],
  ],
  'a function that is called later': [
    ['f() { cd $D; }; f; D={work}', '+'],
    ['f() { cd $D; }; ls; f; D={work}; f', '+'],
    ['f() { cd $D; }; g() { f; }; g; D={work}; f', '+'],
    ['f() { cd $D; }; D="$(cat x)"; f', '-'],
    ['f() { cd $D; }; X=f; $X; D={work}; f', '+'],
    ['f() { cd $D; }; eval "f x"; D={work}; f', '+'],
    ['f() { cd $D; }; if $(cat x); then D={work}; fi; f', '-'],
  ],
  'a value set behind `&&` in the same list': [
    ['false && D={work} || cd $D', '+'],
    ['ls && D={work} && ls; cd $D; ls', '+'],
    ['ls x && D={work} && ls y || cd $D', '+'],
    ['cat x && D={work} | cat; cd $D', '+'],
  ],
  'words behind a `$(...)` that only sets names': [
    ['E=1$(ls) D={work} ls; cd $D', '-'],
    ['ls; E=$(ls) ls D={work}; cd $D; ls', '-'],
    ['E=$(ls) $(ls) D={work}; cd $D', '+'],
    ['D={work} $(cat x); cd $D', '-'],
  ],
  'a move right behind `&&`': [
    ['cd /usr && cd r; ls; cd ..', ROOT, ROOT],
    ['cd /usr && cd r && ls | cat; cd ..', ROOT, ROOT],
    ['cd /usr && (cd /usr && cd q); cd ..', ROOT, ROOT],
    ['cd /tmp && cd $(cat x) && cd ..', '-'],
  ],
  'the folder a copying command stands in': [
    ['cp -a sub/inlink $(pwd); cd inlink; ls', '-'],
    ['ls; cp -a sub/inlink `pwd`; cat inlink/../x; ls', '-'],
    ['cp -a clean $(pwd) && cp -a sub/inlink $(pwd -P); cd inlink', '-'],
    ['cp -a "$(cat x)" $(pwd); cd inlink; ls', '-'],
  ],
  'the name of a function `cd`': [
    ['cd; (ls)', '-'],
    ['cd() { :; }; builtin cd; ls', '-'],
    ['cd() { cd() { :; }; cd; }; cd', '-'],
    ['cd() { :; }; builtin cd; cd "$(cat x)"', '-'],
  ],
  'a value given once by `export`': [
    ['export D; ls; cd "$D"', '-'],
    ['export D={work}; unset D; cd $D; ls', '-'],
    ['export D={work} D=; cd $D', '-'],
    ['export D=$(cat x); ls; cd $D', '-'],
  ],
  'a value the shell around a script puts in': [
    ["D={work}; bash -c 'cd $D'", '+'],
    ["D={work}; ls; bash -c 'ls; cd $D'; ls", '+'],
    [`D={work}; bash -c "bash -c 'cd \\$D'"`, '+'],
    ['D="$(cat x)"; bash -c "cd $D"', '-'],
    ['bash -c "cd $D"; D={work}', '+'],
  ],
  'a name alone that `declare` keeps': [
    ['f() { declare D; cd $D; }; D={work}; f', '-'],
    ['D={work}; declare D=; cd $D; ls', '-'],
    ['D={work}; f() { D=; }; declare D; f; cd $D', '-'],
    ['D={work}; declare "$(cat x)"; cd $D', '-'],
  ],
  'a program that prints only a count': [
    ['S="$(grep -lc x sub/*)"; cat $S/x', '+'],
    ['S="$(ls -d * && ls | wc -l)"; cat $S/x; ls', '-'],
    ['S="$(ls -d *)$(ls | wc -l)"; cat $S/x', '-'],
    ['S="$(ls -d * | grep -c x || ls -d *)"; cat $S/x', '-'],
  ],
  'files that `ls` lists': [
    ['S="$(ls -d up*)"; cat $S/x', '-'],
    ['S="$(ls -d clean* | head -1)"; cat $S/again/again/again/x; ls', '-'],
    ['S="$(ls x*)"; T="$(ls -d up*)"; cat $T/x', '-'],
    ['S="$(ls -d $(cat x)*)"; cat $S/x', '-'],
  ],
  'a value that is only set or printed': [
    ['S=up*; T=$S/x; cat $T', '-'],
    ['S=up*; echo a; tee $S/x; ls', '-'],
    ['S=up*; echo $(cat $S/x)', '-'],
    ['S="$(cat x)*"; cat $S', '-'],
  ],
  '`read` with no text of its own': [
    ['read S < x; ls; cd $S', '-'],
    ['ls | read S; cd $S; ls', '-'],
    ['read -a S <<< "up*"; cat ${S[0]}/x', '+'],
    ['read S <<< "$(cat x)"; cd $S', '-'],
  ],
  'a list whose items do as plain words': [
    ['H=([a]=uplink); cat ${H[a]}/.ai-agent-toolkit/env/x', '-'],
    ['ls; H=([a]=b); H+=([c]=sub/inlink); cat ${H[c]}; ls', '-'],
    ['H=([a]=b); J=([c]=~); ls ${J[c]}/.ai-agent-toolkit/env', '-'],
    ['H=([a]="$(cat x)"); cat ${H[a]}', '-'],
  ],
  'words that go on with a command': [
    ['H=([a]=b); 2>&1 ${H[a]} x', '-'],
    ['H=([a]=b); ls; >y ${H[a]}; ls', '-'],
    ['H=([a]=b); $(ls) ${H[a]}', '-'],
    ['H=([a]=b); "$(cat x)" ${H[a]}', '-'],
  ],
  'a word that was judged before': [
    ['H=([a]=uplink); echo ${H[a]}; cat ${H[a]}', '-'],
    ['H=([a]=inlink); ls ${H[a]}; cd sub; cat ${H[a]}/x', '-'],
    ['H=([a]=sub [b]=inlink); ls ${H[a]} ${H[b]}; cat ${H[a]}/${H[b]}/x', '-'],
    ['H=([a]=inlink); ls ${H[a]}; cd "$(cat x)"; cat ${H[a]}', '-'],
  ],
  'an item that names nothing yet': [
    ['H=([a]=new); ln -s ~ new; cat ${H[a]}/x', '-'],
    ['H=([a]=new/../uplink); cat ${H[a]}; ls', '-'],
    ['mkdir new; H=([a]=new); cp -a uplink new; cat ${H[a]}/uplink/x', '-'],
    ['H=([a]=new); cp -a "$(cat x)" new; cat ${H[a]}/x', '-'],
  ],
  'what stands behind a `$(...)` with `..`': [
    ['cat $(echo a)/../x /proc/self/cwd/y', '-'],
    ['cat $(echo a)/../x; cat /dev/fd/3; ls', '-'],
    ['cat $(echo a)/../x $(echo b)/../y /proc/self/cwd/z', '-'],
    ['cat $(cat x)/../y > /proc/self/cwd/z', '-'],
  ],
  'a pattern of sed or awk': [
    ["sed -n '/../p' /proc/self/cwd/x", '-'],
    ["sed -n '/a..b/p' x; cat /proc/self/cwd/x", '-'],
    ["sed -n '/../p' x | sed -n '/../p' /proc/self/cwd/y", '-'],
    [`sed -n '/../p' "$(cat x)" /proc/self/cwd/y`, '-'],
    ["sed -n '/../w /proc/self/cwd/x' y", ROOT, ROOT],
  ],
  'a move to /dev/null': [
    ['cd /dev/null/../fd; cat 3', '-'],
    ['cd /dev/null/..; cat fd/3; ls', '-'],
    ['cd /dev/null; cd /dev/shm; cat ../fd/3', '-'],
    ['cd /dev/null; cd $(cat x)', '-'],
  ],
  'a link used before it is made': [
    ['cd g; ln -s ~ g; cd g; ls', '-'],
    ['for i in 1 2; do cd g; ln -s ~ g; done', '-'],
    ['mv uplink g; cat uplink/x; cd g; ls', '-'],
    ['ln -s "$(cat x)" g; cd g; ls', '-'],
  ],
  'a copy of the folder it stands in': [
    ['cp -a . c2; cat c2/uplink/x', '-'],
    ['ls; cp -a sub/. c2; cat c2/inlink/x; ls', '-'],
    ['cp -a sub/. c2; cp -a c2/. c3; cat c3/inlink/x', '-'],
    ['cp -a "$(cat x)"/. c2; cd c2/inlink; ls', '-'],
  ],
  'a path that was asked before': [
    ['cp -a sub c2; cat c2/a; cat c2/inlink/x', '-'],
    ['cp -a sub c2; cp -a sub c3; cat c2/inlink/x; ls', '-'],
    ['cp -a sub c2; cd c2; cd inlink; ls', '-'],
    ['cp -a sub c2; cat $(cat c2/inlink/x)', '-'],
  ],
  'the words behind a script, joined anew': [
    [`sh -c '"$@"' a sh -c 'cd; ls'`, '-'],
    ["sh -c 'ls' a sh -c 'ls'; sh -c 'cd; ls'", '-'],
    [`sh -c "sh -c 'cd; ls' a b" c sh -c 'ls'`, '-'],
    ["sh -c '$(cat x)' a sh -c 'cd'", '-'],
    ["sh -c 'false && D=x; cd $D' a sh -c 'ls'", '-'],
  ],
  'a script that was read before': [
    ["sh -c 'ls'; sh -c 'ls'; sh -c 'false && D=x; cd $D'", '+'],
    ["sh -c 'false && D=x; cd $D'; sh -c 'false && D=x; cd $D'; ls", '-'],
    [`sh -c 'ls'; sh -c "sh -c 'ls'; sh -c 'false && D=x; cd \\$D'"`, '+'],
    ["sh -c 'ls'; sh -c 'ls; D=$(cat x); cd $D'", '-'],
  ],
  'one command that is read once for each value of a name': [
    ['X=a; X=b; cd /tmp && cd r 2>$X && cd .. && cd ..', ROOT, ROOT],
    ['X=a; X=b; cd /usr && cd lib 2>$X && cd .. && cd .. && cat proc/self/cwd/x', '-'],
    ['X=a; X=b; cd /usr && E=$X cd lib && cd .. && cd .. && cat dev/fd/3; ls', '-'],
    ['X=a; X=b; Y=c; Y=d; cd /usr && cd lib >$X 2>$Y && cd .. && cd .. && cat proc/self/cwd/x', '-'],
    ['X=a; X=b; cd /usr && command cd lib <$X && cd .. 2>$X && cd .. && cat proc/self/cwd/x', '-'],
    ['X=$(cat x); X=b; X=c; cd /usr && cd lib 2>$X && cd .. && cd .. && cat proc/self/cwd/x', '-'],
  ],
  'a command in a chain that is no move': [
    ['cd /tmp && cd r && $X && cd ..', ROOT, ROOT],
    ['X="cd .."; cd /usr && cd lib && $X && cd .. && cat proc/self/cwd/x', '-'],
    ['X=ls; X="cd .."; cd /usr && cd lib && ls && E=1 $X && cd .. && cat proc/self/cwd/x; ls', '-'],
    ['X=echo; read X < f; cd /usr && cd lib && command $X && cd .. && cat proc/self/cwd/x', '-'],
    ['A=(cd ..); cd /usr && cd lib && "${A[@]}" && cd .. && cat proc/self/cwd/x', '-'],
    ['cd /usr && cd lib && command -- popd && cd .. && cat proc/self/cwd/x', '-'],
    ['cd /usr && cd lib && {popd,} && cd .. && cat proc/self/cwd/x', '-'],
    ['cd /usr && cd lib && p?pd && cd .. && cat proc/self/cwd/x', '-'],
    ['cd /usr && cd lib && "$(cat x)" && cd .. && cat proc/self/cwd/x', '-'],
  ],
  'a move in quotes to a value that may be empty': [
    ['false && D=sub; cd $D', '+'],
    ['false && D=sub; cd "$D"; cd $D', '+'],
    ['false && D=sub; ls "$D"; cd ${D}; ls', '+'],
    ['false && D=sub; read D < x; cd "$D"', '-'],
    ['false && D=sub; ls && D=clean; cd "$D"', '-'],
    ['false && D=$(cat x); cd "$D"', '-'],
    ['false && A=x; ls && D=$A/y; cd "$D"', '-'],
    ['false && D=sub; cd "/$D"', '-'],
    // These hold a folder without the line.
    ['false && OLDPWD=sub; cd "$OLDPWD"', '+'],
    ['false && _=sub; cd "$_"', '+'],
    ['false && USERPROFILE=sub; cd "$USERPROFILE"', '+'],
  ],
  'a command that a value gives in one word': [
    ['P=popd; cd /usr && $P && cd usr && cd .. && cat proc/self/cwd/x', '+'],
    ['P=popd; cd /usr && $P && ls && cd usr && cd .. && cat proc/self/cwd/x; ls', '+'],
    ['P=cd; Q=..; cd /usr && $P $Q && cat proc/self/cwd/x', '-'],
    ['P=$(cat x); cd /usr && $P && cd usr && cd .. && cat proc/self/cwd/x', '+'],
  ],
  'a value read as a command with its words': [
    // The value may be empty, so its first word is no move that is sure (#2366 row 82).
    ['false && P="cd /tmp/a/b"; cd /usr && $P && cd ..', ROOT, ROOT],
    ['P="cd /proc/self"; $P && cat cwd/x', '+'],
    ['P="cd .."; ls; cd /usr; $P 2>/dev/null; cat proc/self/cwd/x', '+'],
    ['P="env cd .."; Q="cd .."; cd /usr; $P; $Q; cat proc/self/cwd/x', '+'],
    ['P="cd $(cat x)"; cd /usr && $P && cd usr && cd .. && cat proc/self/cwd/x', '+'],
    ['P="cat /proc/self/cwd/x"; $P', '+'],
    ['P="ln -s"; $P ~ g; cd g; ls', '+'],
  ],
  'a `mapfile` that runs no text': [
    ['cd /usr && cd lib && mapfile -t -d C -C "cd .." A < f && cd .. && cat proc/self/cwd/x', '+'],
    ['cd /usr && cd lib && mapfile -t A < f && mapfile -C "cd .." A < f && cd .. && cat proc/self/cwd/x; ls', '+'],
    ['cd /usr && cd lib && mapfile {-C,"cd ..;:"} A < f && cd .. && cat proc/self/cwd/x', '+'],
    ['cd /usr && cd lib && mapfile $(cat x) A < f && cd .. && cat proc/self/cwd/x', '-'],
    ['cd /usr && cd lib && mapfile "-C" "cd ..;:" A < f && cd .. && cat proc/self/cwd/x', '+'],
  ],
  'a plain `cd` from the root behind a move that is not seen': [
    ['cd /usr && . ./f && (cd /tmp && ls) && cd usr && cd .. && cat proc/self/cwd/x', '+'],
    ['cd /usr && . ./f && cd /tmp && cd r && popd && cd usr && cd .. && cat proc/self/cwd/x; ls', '+'],
    ['cd /usr && . ./f && cd /tmp; . ./g && cd usr && cd .. && cat proc/self/cwd/x', '+'],
    ['cd /usr && . ./f && cd /$(cat x) && cd usr && cd .. && cat proc/self/cwd/x', '-'],
    ['cd /usr && . ./f && cd /tmp | cat && cd usr && cd .. && cat proc/self/cwd/x', '+'],
    ['cd /usr && . ./f && if cd /tmp; then ls; fi && cd usr && cd .. && cat proc/self/cwd/x', '+'],
    ['cd /usr && . ./f && cd /tmp/$X && cd usr && cd .. && cat proc/self/cwd/x', '-'],
    ['cd /usr && . ./f && cd ~- && cd usr && cd .. && cat proc/self/cwd/x', '-'],
    ['cd /usr && . ./f && cd /tmp && cd - && cd usr && cd .. && cat proc/self/cwd/x', '+'],
  ],
  // A name beside a keyed list counts as one that may hold an item, whatever sets it. Rules that took some names for free let
  // these lines, and those of each place below with a name in it, reach Toolkit's folder: each found the names in fewer ways than bash has.
  'a name that the line does not set': [
    ['H=([a]=sub [b]=inlink); read x <<< "${H[a]}"; read y <<< "${H[b]}"; cat "$x/$y/z"; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); ls "${H[a]}"; cat "$_/$y/z"; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); read <<< "${H[a]}"; cat "$REPLY/$y/z"; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); f() { cat "$x/$y/z"; }; x=${H[a]} y=${H[b]} f; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); $(cat f) <<< "${H[a]}"; cat "$x/$y/z"; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); read q? <<< "${H[a]}"; cat "$qx/$qy/z"; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); read q""x <<< "${H[a]}"; read q\'\'y <<< "${H[b]}"; cat "$qx/$qy/z"; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); n=q; read "${n}x" <<< "${H[a]}"; read "${n}y" <<< "${H[b]}"; cat "$qx/$qy/z"; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); read q{x,_} <<< "${H[a]}"; read q{y,_} <<< "${H[b]}"; cat "$qx/$qy/z"; git show ${H[a]}', '-'],
    ['H=([a]=su [b]=inlin); read x <<< "${H[a]}"; read y <<< "${H[b]}"; cat "$x"b/"$y"k/z; git show ${H[a]}', '-'],
    ['H=([a]=su [b]=inlin); f() { cat "$x"b/"$y"k/z; }; x=${H[a]} y=${H[b]} f; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); mapfile -C \'. ./f\' -c 1 Z < t; cat "$x/$q/z"; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); declare "$(cat f)=1"; cat "$x/$q/z"; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); read "$g" < t; cat "$x/$q/z"; git show ${H[a]}', '-'],
  ],
  'a name that only plain text sets': [
    ['H=([a]=sub [b]=inlink); S=${H[a]}; k=inlink; cat $S/$k/$(basename x); git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); S=1; S[0]=${H[a]}; cat $S/$(basename x)/z; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); S=1; S=(${H[a]} 1); cat $S/$(basename x)/z; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); for S in 1; do :; done; for S in "${H[@]}"; do cat $S/$(basename x)/z; done; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); for S; do cat $S/$(basename x)/z; done; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); P=${H[a]}; S=$P; cat $S/$(basename x)/z; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); S=1; cat $S/${H[b]}$(basename x)/z; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); S=1; x=${H[a]}; cat $(basename x)/$S/$x/z; git show ${H[a]}', '-'],
    ['H=([a]=sub [b]=inlink); read P < t; S=1; S+=$P; cat $S/$(basename x)/z; git show ${H[a]}', '-'],
  ],
  'the parts of a word between its spaces': [
    // A name with a space that is not the plain one (#2366 row 82).
    [`H=([a]=to [b]=link); cat "spaced/\${H[a]}${NO_BREAK_SPACE}\${H[b]}/x"`, '-'],
    ['H=([a]=sub/to [b]=link [c]=3 [d]=4 [e]=5 [f]=6); cat "${H[a]} ${H[b]}"', '-'],
    ['H=([a]=sub/to [b]=link/x [c]=3 [d]=4 [e]=5 [f]=6); cat "${H[a]} ${H[b]}${H[c]}${H[c]}${H[c]}${H[c]}"', '-'],
    ['H=([a]=sub/to [b]=link/x [c]=3 [d]=4 [e]=5 [f]=6); cat "${H[a]}${H[c]}${H[c]} ${H[b]}${H[c]}${H[c]}"', '-'],
    ['H=([a]=sub/to [b]=link/x [c]=3 [d]=4 [e]=5 [f]=6); cat "--file=${H[a]}${H[c]}${H[c]} ${H[b]}${H[c]}${H[c]}"', '-'],
    ['H=([a]=sub/to [b]=link/x [c]=3 [d]=4 [e]=5 [f]=6); cat "x ${H[c]}${H[c]} y=${H[a]} ${H[b]}${H[c]}${H[c]}"', '-'],
    ['H=([a]=sub/to [b]=link/x [c]=3 [d]=4 [e]=5 [f]=6); cat "-f${H[a]}${H[c]}${H[c]} ${H[b]}${H[c]}${H[c]}"', '-'],
    ['H=([a]=sub/TO [b]=LINK/x [c]=3 [d]=4 [e]=5 [f]=6); cat "${H[a]}${H[c]}${H[c]} ${H[b]}${H[c]}${H[c]}"', '-'],
    ['H=([a]=to [b]=link/x [c]=3 [d]=4 [e]=5 [f]=6); cat "sub/${H[a]}${H[c]}${H[c]} ${H[b]}${H[c]}${H[c]}"', '-'],
    ['H=([a]=to [b]=link/x [c]=3 [d]=4 [e]=5 [f]=6); cat "{work}/sub/${H[a]}${H[c]}${H[c]} ${H[b]}${H[c]}${H[c]}"', '-'],
    ['H=([a]="sub/to link" [b]=x [c]=3 [d]=4 [e]=5 [f]=6); cat "${H[a]}${H[c]}${H[c]} ${H[b]}${H[c]}${H[c]}"', '-'],
    ['H=([a]="to link" [b]=x [c]=3 [d]=4 [e]=5 [f]=6); cat "sub/${H[a]}${H[c]}${H[c]} ${H[b]}${H[c]}${H[c]}"', '-'],
    ['H=([a]=1 [b]=2 [c]=3 [d]=4 [e]=5 [f]=6); cat "sub/to ${H[a]}ink ${H[b]}${H[c]}${H[c]} ${H[c]}"', '-'],
    ['H=([a]=1 [b]=sub/inlink [c]=3 [d]=4 [e]=5 [f]=6); cat "x ${H[a]} ${H[b]}/x ${H[c]} ${H[c]} ${H[c]}"', '-'],
    ['H=([a]=1 [b]=.. [c]=3 [d]=4 [e]=5 [f]=6); cat "x ${H[a]} ${H[b]}/x ${H[c]} ${H[c]} ${H[c]}"', '-'],
    ['H=([a]=1 [b]=/proc/self/cwd [c]=3 [d]=4 [e]=5 [f]=6); cat "x ${H[a]} ${H[b]}/x ${H[c]} ${H[c]} ${H[c]}"', '-'],
    ['cd sub; H=([a]=to [b]=link/x [c]=3 [d]=4 [e]=5 [f]=6); cat "${H[a]}${H[c]}${H[c]} ${H[b]}${H[c]}${H[c]}"', '-'],
    ['cd sub; H=([a]=to [b]=link/x [c]=3 [d]=4 [e]=5 [f]=6); cat "C:${H[a]}${H[c]}${H[c]} ${H[b]}${H[c]}${H[c]}"', '-'],
    ['H=([a]=to [b]=link/x [c]=3 [d]=4 [e]=5 [f]=6); cat "//x/${H[a]}${H[c]}${H[c]} ${H[b]}${H[c]}${H[c]}"', '-'],
    ['H=([a]=to [b]=link/x [c]=3 [d]=4 [e]=5 [f]=6); cat "~/../work/sub/${H[a]}${H[c]}${H[c]} ${H[b]}${H[c]}${H[c]}"', '-'],
    ['H=([a]=to [b]=link/x [c]=3 [d]=4 [e]=5 [f]=6); cat "./sub/./${H[a]}${H[c]}${H[c]} ${H[b]}${H[c]}${H[c]}"', '-'],
    ['H=([a]=to [b]=link/x [c]=3 [d]=4 [e]=5 [f]=6); D=sub; cat "$D/${H[a]}${H[c]}${H[c]} ${H[b]}${H[c]}${H[c]}"', '-'],
  ],
  'an option of a copy': [
    ['cp -Rt. sub/inlink; cd inlink; ls', '+'],
    ['cp -fat. sub/inlink; cat inlink/../x', '+'],
    ['cp "-at." sub/inlink; cat inlink/../x', '+'],
    ['cp -a"t." sub/inlink; cat inlink/../x', '+'],
    ['cp -vat"$PWD" sub/inlink; cat inlink/../x', '+'],
    ['cp -at"$(pwd)" sub/inlink; cat inlink/../x', '+'],
    ['cp -t. -d sub/inlink; cat inlink/../x', '-'],
    ['cp --no-deref sub/inlink .; cat inlink/../x', '+'],
    ['cp --preserve=links -r sub/inlink .; cat inlink/../x', '-'],
    ['ls; cp -at. sub/*; cat inlink/../x', '+'],
    ['sudo cp -at. sub/inlink; cat inlink/../x', '+'],
    ['D=-at.; cp $D sub/inlink; cat inlink/../x', '+'],
    ['mv -t. sub/inlink; cat inlink/../x', '-'],
    ['ln -st. sub/inlink; cat inlink/../x', '-'],
    ['rsync -at sub/inlink .; cat inlink/../x', '-'],
  ],
  'the braces of a copy': [
    ['cp -a {sub/inlink,b} {.,}; cat inlink/../x', '+'],
    ['cp -a {sub/,}inlink .; cat inlink/../x', '+'],
    ['cp -a {{sub,b}/inlink,c} .; cat inlink/../x', '+'],
    ['cp -a {sub/inlink,"$x"} .; cat inlink/../x', '-'],
    ['cp -a {sub/inlink,b\\ c} .; cat inlink/../x', '+'],
    ['cp -a {"$(cat f)",sub/inlink} .; cat inlink/../x', '+'],
    ['cp -a sub/{a..z}nlink .; cat inlink/../x', '+'],
    ['{mv,sub/inlink,.}; cat inlink/../x', '+'],
    ['env {cp,-a,sub/inlink,.}; cat inlink/../x', '+'],
    ['P={cp,-a}; mv {sub/inlink,x} .; cat inlink/../x', '+'],
  ],
  'what a loop, a block or a function reads': [
    [`while read S; do cat $S/x; done <<<'inl*'`, '+'],
    [`while read S; do cat $S/x; done <<< a <<< 'inl*'`, '+'],
    [`read S <<< a <<< 'inl*'; cat $S/x`, '+'],
    [`while read S; do cat $S/x; done 2>/dev/null <<< 'inl*'`, '+'],
    [`while read S; do cat $S/x; done 0<<< 'inl*'`, '+'],
    [`while read S; do cat $S/x; done <<< 'inl*' | cat`, '+'],
    [`until ! read S; do cat $S/x; done <<< 'inl*'`, '+'],
    [`for i in 1; do read S; cat $S/x; done <<< 'inl*'`, '+'],
    [`case x in x) read S; cat $S/x;; esac <<< 'inl*'`, '+'],
    [`f() { read S; cat $S/x; }; f <<< 'inl*'`, '+'],
    [`f() { read S; cat $S/x; } <<< 'inl*'; f`, '+'],
    [`f() { read S; }; f <<< 'inl*'; cat $S/x`, '+'],
    [`exec <<< 'inl*'; read S; cat $S/x`, '+'],
    [`exec 3<<< 'inl*'; read -u 3 S; cat $S/x`, '+'],
    [`bash -c 'read S; cat $S/x' <<< 'inl*'`, '+'],
    [`{ { read S; cat $S/x; }; } <<< 'inl*'`, '+'],
    [`{ while read S; do cat $S/x; done; } <<< 'inl*'`, '+'],
    [`W='inl*'; while read S; do cat $S/x; done <<< "$W"`, '+'],
    ['while read S; do cat $S/x; done <<< "$(ls -d inl*)"', '+'],
    ['while read S; do cat $S/x; done <<< inl*', '+'],
    [`while IFS=, read -r S T; do cat $T/x; done <<< 'x,inl*'`, '+'],
    [`while read S; do T=$S; done <<< 'inl*'; cat $T/x`, '+'],
    ['while mapfile -t S; do cat ${S[0]}/x; done <<< \'inl*\'', '+'],
  ],
  'what printf puts into a name': [
    [`printf "-v" S 'inl*'; cat $S/x`, '+'],
    [`printf -v "S" 'inl*'; cat $S/x`, '+'],
    [`printf -v S -- 'inl*'; cat $S/x`, '+'],
    ['printf -v S[0] \'inl*\'; cat ${S[0]}/x', '+'],
    [`builtin printf -v S 'inl*'; cat $S/x`, '+'],
    [`printf -v S 'inl%%*'; cat $S/x`, '+'],
    [`printf -v S 'inl\\x2a'; cat $S/x`, '+'],
    [`printf -v S 'inl\\052'; cat $S/x`, '+'],
    [`printf -v S %b 'inl\\u002A'; cat $S/x`, '+'],
    [`printf -v S 'inl%c' '*'; cat $S/x`, '+'],
    ['printf -v S inl\\*; cat $S/x', '+'],
    [`W='inl*'; printf -v S %s "$W"; cat $S/x`, '+'],
    [`printf -v S '%*s' 1 'inl*'; cat $S/x`, '+'],
    ['printf -v S %s "$(ls -d inl*)"; cat $S/x', '+'],
    [`ls; if printf -v S 'inl*'; then cat $S/x; fi`, '+'],
    [`n=S; printf -v "$n" 'inl*'; cat $S/x`, '+'],
    [`printf {-v,S} 'inl*'; cat $S/x`, '+'],
  ],
  'the words that set gives a line': [
    [`set 'inl*' b; cat $1/x`, '+'],
    [`set -- "inl"'*'; cat $1/x`, '+'],
    ['set -- inl\\*; cat $1/x', '+'],
    [`set -f -- 'inl*'; set +f; cat $1/x`, '+'],
    [`W='inl*'; set -- "$W"; cat $1/x`, '+'],
    ['A=(\'inl*\'); set -- "${A[@]}"; cat $1/x', '-'],
    ['set -- \'inl*\'; cat ${1%x}/x', '+'],
    ['set -- \'inl*\'; cat ${@:1}', '+'],
    ['set -- \'inl*\'; cat ${*}', '+'],
    ['set -- a b c d e f g h i \'inl*\'; cat ${10}/x', '+'],
    ['set -- \'inl*\'; A=("$@"); cat ${A[0]}/x', '+'],
    ['set -- "$(ls -d inl*)"; cat $1/x', '+'],
    [`builtin set -- 'inl*'; cat $1/x`, '+'],
    [`f() { set -- 'inl*'; cat $1/x; }; f`, '+'],
    [`set -- 'inl*'; bash -c "cat $1/x"`, '+'],
  ],
  'a script that a shell reads': [
    [`D=sub; sh <<<'cd $D'`, '+'],
    [`D=sub; sh <<< a <<< 'cd $D'`, '+'],
    [`D=sub; sh 0<<< 'cd $D'`, '+'],
    [`D=sub; /bin/sh <<< 'cd $D'`, '+'],
    [`D=sub; env sh <<< 'cd $D'`, '+'],
    [`D=sub; exec sh <<< 'cd $D'`, '+'],
    [`D=sub; sh -s x y <<< 'cd $D'`, '+'],
    [`D=sub; sh -x 2>/dev/null <<< 'cd $D'`, '+'],
    [`D=sub; { sh; } <<< 'cd $D'`, '+'],
    [`D=sub; (sh) <<< 'cd $D'`, '+'],
    [`D=sub; if ls; then sh; fi <<< 'cd $D'`, '+'],
    [`D=sub; f() { sh; }; f <<< 'cd $D'`, '+'],
    [`D=sub; exec <<< 'cd $D'; sh`, '+'],
    ['D=sub; sh <<< "cd \\$D"', '+'],
    ['P=/proc/self/cwd; sh <<< "cd $P; cat x"', '-'],
    [`sh <<< 'cat /proc/self/cwd/x'`, '+'],
    [`sh <<< 'S=inl*; cat $S/x'`, '+'],
    [`sh <<< 'cd; ls'`, '+'],
    [`sh <<< "sh <<< 'cd; ls'"`, '+'],
    [`bash -c "sh <<< 'cd; ls'"`, '+'],
    [`D=sub; . /dev/stdin <<< 'cd; ls'`, '+'],
  ],
  'an input behind other redirects, or from further off': [
    ['cp -r --targ=. sub/inlink; cat inlink/../x', '+'],
    ['cp -a --ta . sub/inlink; cat inlink/../x', '+'],
    [`(read S; cat $S/x) 2>/dev/null <<< 'inl*'`, '+'],
    [`(read S; cat $S/x) 2>&1 <<< 'inl*'`, '+'],
    [`(while read S; do cat $S/x; done) 2>/dev/null <<< 'inl*'`, '+'],
    [`D=sub; (sh) 2>/dev/null <<< 'cd $D'`, '+'],
    [`[[ -n x ]] && { read S; cat $S/x; } <<< 'inl*'`, '+'],
    [`if ls; then read S; cat $S/x; fi 2>/dev/null <<< 'inl*'`, '+'],
    [`f() { read S; cat $S/x; }; ls; time f <<< 'inl*'`, '+'],
    [`eval 'read S; cat $S/x' <<< 'inl*'`, '+'],
    [`timeout 5 bash -c 'read S; cat $S/x' <<< 'inl*'`, '+'],
    [`read S 2>&1 <<< 'inl*'; cat $S/x`, '+'],
    [`while read S; do cat $S/x; done 2>&1 <<< 'inl*'`, '+'],
    [`{ read S; cat $S/x; } 2>&1 <<< 'inl*'`, '+'],
    [`(read S; cat $S/x) >&2 <<< 'inl*'`, '+'],
    [`(read S; cat $S/x) 2>&- <<< 'inl*'`, '+'],
    [`(read S; cat $S/x) {f}>/dev/null <<< 'inl*'`, '+'],
    [`(read S; cat $S/x) &>/dev/null <<< 'inl*'`, '+'],
    [`D=sub; sh 2>&1 <<< 'cd $D'`, '+'],
    [`D=sub; (sh) 2>&1 <<< 'cd $D'`, '+'],
    [`D=sub; bash -s 2>&1 <<< 'cd $D'`, '+'],
    [`D=sub; f() { sh; }; f 2>&1 <<< 'cd $D'`, '+'],
    [`D=sub; sh 3>&1 1>&2 <<< 'cd $D'`, '+'],
    [`f() { read S; cat $S/x; }; f 2>&1 <<< 'inl*'`, '+'],
    [`bash -c 'read S; cat $S/x' 2>&1 <<< 'inl*'`, '+'],
    [`exec 2>&1 <<< 'inl*'; read S; cat $S/x`, '+'],
    [`builtin exec <<< 'inl*'; read S; cat $S/x`, '+'],
    [`ls && exec 0<<< 'inl*' && read S && cat $S/x`, '+'],
    [`D=sub; exec 2>&1 <<< 'cd $D'; sh`, '+'],
  ],
  'a wildcard that set puts in the names for, or one written by its number': [
    ['set -f -- inl*; set +f; cat $1/x', '+'],
    ['set -f; set -- inl*; set +f; cat $1/x', '+'],
    ['set -ef; set -- inl*; set +f; cat ${1}/x', '+'],
    ['set -o noglob; set -- inl*; set +o noglob; cat $1/x', '+'],
    ['set -- a; set -f; set b inl*; set +f; cat $2/x', '+'],
    ['ls; set "-f"; set -- inl*; set +f; cat $@', '+'],
    ['set -- inl*; cd $1', '-'],
    [`set -- $'inl\\x2a'; cat $1/x`, '+'],
    [`set -- $'it\\'s inl*'; cat $2/x`, '+'],
    [`set -- "a" $'b' 'inl*'; cat $3/x`, '+'],
    [`S=$'inl\\x2a'; cat $S/x`, '+'],
    [`S=$'inl\\052'; cat $S/x`, '+'],
    [`S=$'inl\\x5bk]'; cat $S/x`, '+'],
    ['S=(x $\'inl\\x2a\'); cat ${S[1]}/x', '+'],
    [`read S <<< $'inl\\x2a'; cat $S/x`, '+'],
    [`while read S; do cat $S/x; done <<< $'a\ninl\\u002a'`, '+'],
    [`printf -v S $'inl\\x2a'; cat $S/x`, '+'],
    [`printf -v S 'inl%(*)T' 0; cat $S/x`, '+'],
    [`printf -v S %q 'inl*'; cat $S/x`, '+'],
  ],
  'a name beside a keyed list, set by read': [
    ['declare -A H=([a]=inlink [b]=x); read -aS <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); read -raS <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); read -r -aS <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); read -"raS" <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); read -ra\'S\' <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); read -r\\aS <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); read -raS[0] <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; read $n <<< "${H[a]}"; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; read n < f; read T$n <<< "${H[a]}"; cat sub/$TU/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; read -ra$n <<< "${H[a]}"; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); P=ls; P+=x; $P x <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); P=ls; read P < f; ls | $P x <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); P=ls; read P < f; X=1 $P x <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); P=ls; read P < f; if $P x <<< "${H[a]}"; then ls; fi; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); builtin read -raS <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); (n=T); n=S; n+=1; while read -r $n; do ls; done <<< "${H[a]}"; cat sub/$S1/x; git show ${H[b]}', '-'],
  ],
  'a name beside a keyed list, set by mapfile and readarray': [
    ['declare -A H=([a]=inlink [b]=x); mapfile -t S <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; mapfile -t $n <<< "${H[a]}"; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; read n < f; readarray -t T$n <<< "${H[a]}"; cat sub/$TU/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); readarray -t S <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; readarray $n < f; cat sub/$ST/x; git show ${H[b]}', '-'],
  ],
  'a name beside a keyed list, set by printf -v': [
    ['declare -A H=([a]=inlink [b]=x); printf -vS %s "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); printf -v S %s "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); printf "-vS" %s "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); printf -vS[0] %s "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); read y <<< "${H[a]}"; printf -vS %s "$y"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); read y <<< "${H[a]}"; printf -vS[0] %s "$y"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); read y <<< "${H[a]}"; n=S; n+=T; printf -v $n %s "$y"; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); read y <<< "${H[a]}"; n=S; n+=T; printf -v$n %s "$y"; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); read y <<< "${H[a]}"; n=S; read n < f; printf -v "T$n" %s "$y"; cat sub/$TU/x; git show ${H[b]}', '-'],
  ],
  'a name beside a keyed list, set by wait -p': [
    ['declare -A H=([a]=inlink [b]=x); wait -pS; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); wait -npS; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); wait -n -pS; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; wait -p $n; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; wait -np$n; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); wait -np "S"; cat sub/$S/x; git show ${H[b]}', '-'],
  ],
  'a name beside a keyed list, set by compgen -V': [
    ['declare -A H=([a]=inlink [b]=x); compgen -VS -W "inlink"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); compgen -V S -W "inlink"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); compgen -cVS; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); compgen -W "inlink" -VS; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; compgen -V $n -W "inlink"; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; compgen -V$n -W "inlink"; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); builtin compgen -VS -W "inlink"; cat sub/$S/x; git show ${H[b]}', '-'],
  ],
  'a name beside a keyed list, set by getopts': [
    ['declare -A H=([a]=inlink [b]=x); getopts ab S; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); getopts a:b S -a "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; getopts ab $n; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; read n < f; getopts ab T$n; cat sub/$TU/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); getopts a: o -a${H[a]}; cat sub/$OPTARG/x; git show ${H[b]}', '-'],
  ],
  'a name beside a keyed list, set by declare': [
    ['declare -A H=([a]=inlink [b]=x); declare S="${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); declare "S=${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); declare S""="${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; declare $n="${H[a]}"; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; declare "$n=${H[a]}"; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; read n < f; declare T$n="${H[a]}"; cat sub/$TU/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S=inlink; n+=x; declare $n; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); read y <<< "${H[a]}"; declare S=$y; cat sub/$S/x; git show ${H[b]}', '-'],
  ],
  'a name beside a keyed list, set by local': [
    ['declare -A H=([a]=inlink [b]=x); local S="${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); local "S=${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); local S""="${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; local $n="${H[a]}"; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; local "$n=${H[a]}"; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; read n < f; local T$n="${H[a]}"; cat sub/$TU/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S=inlink; n+=x; local $n; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); read y <<< "${H[a]}"; local S=$y; cat sub/$S/x; git show ${H[b]}', '-'],
  ],
  'a name beside a keyed list, set by export': [
    ['declare -A H=([a]=inlink [b]=x); export S="${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); export "S=${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); export S""="${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; export $n="${H[a]}"; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; export "$n=${H[a]}"; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; read n < f; export T$n="${H[a]}"; cat sub/$TU/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S=inlink; n+=x; export $n; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); read y <<< "${H[a]}"; export S=$y; cat sub/$S/x; git show ${H[b]}', '-'],
  ],
  'a name beside a keyed list, set by a nameref': [
    ['declare -A H=([a]=inlink [b]=x); declare -n R=S; read R <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; declare -n R=$n; R="${H[a]}"; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); declare -nR=S; read R <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); local -n R=S; R="${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
  ],
  'a name beside a keyed list, set by unset': [
    ['declare -A H=([a]=inlink [b]=x); unset n; n=S; read $n <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; unset n; read $n <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); P=ls; unset P; $P x <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
  ],
  'a name beside a keyed list, set by others': [
    ['declare -A H=([a]=inlink [b]=x); exec {S}< f; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); coproc S { ls; }; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); let S=1; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; let $n=1; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); (( S = 1 )); cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); select S in inlink; do ls; done; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); for S in "${H[a]}"; do ls; done; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=S; n+=T; for i in 1; do printf -v $n %s inlink; done; cat sub/$ST/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); trap \'read S""T <<< "${H[a]}"; cat sub/$ST/x\' DEBUG; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); n=\'read -aS\'; n+=x; $n <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); alias r=\'read -raS\'; r <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); X=; X=; $X read -raS <<< "${H[a]}"; cat sub/$S/x; git show ${H[b]}', '-'],
  ],
  'which of the inputs of a block a command reads': [
    [`{ read S; read T; cat $T/x; } <<< a <<< 'inl*'`, '+'],
    [`{ read S; read T; cat $T/x; } <<< 'inl*' <<< a`, '+'],
    [`{ read S; } <<< a; { read T; cat $T/x; } <<< 'inl*'`, '+'],
    [`{ read S; } <<< 'a'; { read T; cat $T/x; } <<< 'a' <<< a <<< 'inl*'`, '+'],
    [`{ read S <<< a; read T; cat $T/x; } <<< 'inl*'`, '+'],
    [`W='inl*'; { read S; cat $S/x; } <<< a <<< "$W"`, '+'],
    [`{ read W; read S; cat $S/x; } <<< 'inl*' <<< "$W"`, '+'],
    [`{ read A; } <<< 'inl*'; { read B; } <<< "$A"; { read C; cat $C/x; } <<< b <<< "$B"`, '+'],
    ['{ read S; cat $S/x; } <<< a <<< "$(ls -d inl*)"', '+'],
    ['{ read A; } <<< "$(ls -d inl*)"; { read B; cat $B/x; } <<< b <<< "$A"', '+'],
    [`{ read S S S; cat $S/x; } <<< a <<< a <<< 'inl*'`, '+'],
    [`{ read a b c d; cat $c/x; } <<< 'inl*' <<< a`, '+'],
    [`f() { read S; cat $S/x; }; f <<< a; f <<< 'inl*'`, '+'],
    [`exec <<< 'inl*'; read A; exec <<< a; read S; cat $S/x`, '+'],
    [`exec <<< a; read S; cat $S/x; exec <<< 'inl*'`, '+'],
    ['{ mapfile A; cat ${A[0]}/x; } <<< a <<< \'inl*\'', '+'],
    [`{ read; cat $REPLY/x; } <<< a <<< 'inl*'`, '+'],
    [`{ sh; sh; } <<< 'ls' <<< 'cd; ls'`, '+'],
    [`sh <<< 'ls'; { sh; } <<< 'cd; ls'`, '+'],
    [`{ sh; } <<< 'ls'; (sh) <<< 'cd; ls'`, '+'],
    [`{ sh; } <<< 'cd; ls'; sh <<< 'ls'`, '+'],
    [`D=sub; { ls; sh; } <<< 'cd $D' <<< 'ls'`, '+'],
    [`sh <<< 'ls' <<< 'cd; ls'; sh`, '+'],
  ],
  'a read of a word of the line with a letter behind it': [
    [`set -- 'in*'; cat $1k/x`, '+'],
    [`set -- 'in*'; ls; cat $1k/x $1`, '+'],
    [`set -- a 'in*'; cat $2k/x`, '+'],
    [`set -- 'inl*'; cat $10/x`, '+'],
    [`set -- 'inl*'; bash -c "cat $1k/x"`, '+'],
    [`set -- 'inl*'; S=$1x; cat $S/y`, '+'],
    ['set -- "$(ls -d inl*)"; cat $1k/x', '+'],
    [`set -- 'inl*'; cat $*x/y`, '+'],
  ],
  'a command that sets a name, given by a value': [
    ['declare -A D=([t]=ai-agent-toolkit); O=read; $O -raP <<< "${D[t]}"; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=ad; re$O -raP <<< "${D[t]}"; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=\'read -raP\'; $O <<< "${D[t]}"; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=\'printf -vP\'; for x do $O %s "${D[t]}"; done; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=\'mapfile\'; $O -t P <<< "${D[t]}"; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); set -- read; "$1" -raP <<< "${D[t]}"; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); set -- read -raP; "$@" <<< "${D[t]}"; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=(read); ${O[0]} -raP <<< "${D[t]}"; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); $(echo read) -raP <<< "${D[t]}"; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); for x do $(echo read) -raP <<< "${D[t]}"; done; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); if ls; then `echo read` -raP <<< "${D[t]}"; fi; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); for x do $\'\\x72ead\' -raP <<< "${D[t]}"; done; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); "" $(echo read) -raP <<< "${D[t]}"; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); builtin command $(echo read) -raP <<< "${D[t]}"; ls ~/.$P/user-state', '-'],
  ],
  'a command that sets a name, its options given by a value': [
    ['declare -A D=([t]=ai-agent-toolkit); O="-r -aP"; read $O <<< "${D[t]}"; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=-raP; read $O <<< "${D[t]}"; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O="-r -aP"; IFS= read $O <<< "${D[t]}"; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=aP; for x do read -r$O <<< "${D[t]}"; done; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O="-r -aP"; while read $O; do ls ~/.$P/user-state; done <<< "${D[t]}"', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); for x do read $(echo -raP) <<< "${D[t]}"; done; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); for x do read ${O:--raP} <<< "${D[t]}"; done; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=-aP; for x do read -r 2>&1 $O <<< "${D[t]}"; done; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); read -r y <<< "${D[t]}"; read -r O <<< "-vP %s"; printf $O "$y"; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); for x do printf $(echo -vP) %s "${D[t]}"; done; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O="-n -pP"; wait $O; ls ~/.$P/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O="-W ai-agent-toolkit -VP"; compgen $O; ls ~/.$P/user-state; git show ${D[t]}', '-'],
  ],
  'a command that sets a name, its name given by a value': [
    ['declare -A D=([t]=ai-agent-toolkit); O=P; O+=Q; read -r $O <<< "${D[t]}"; ls ~/.$PQ/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; read -r P$O <<< "${D[t]}"; ls ~/.$PQ/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; read -r x P$O <<< "x ${D[t]}"; ls ~/.$PQ/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; mapfile -t P$O <<< "${D[t]}"; ls ~/.$PQ/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; printf -v P$O %s "${D[t]}"; ls ~/.$PQ/user-state', '+'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; declare P$O="${D[t]}"; ls ~/.$PQ/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; export P$O="${D[t]}"; ls ~/.$PQ/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; coproc P$O { ls; }; ls ~/.$PQ/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; for P$O in "${D[t]}"; do ls; done; ls ~/.$PQ/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; select P$O in "${D[t]}"; do ls ~/.$PQ/user-state; done', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); for x do read -r P$(echo Q) <<< "${D[t]}"; done; ls ~/.$PQ/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); for x do read -r P{Q,R} <<< "${D[t]}"; done; ls ~/.$PQ/user-state', '-'],
  ],
  'a name that is glued to the options in front of it': [
    ['declare -A D=([t]=ai-agent-toolkit); set -- 1; for x do read -raP <<< "${D[t]}"; done; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); for x do printf -vP %s "${D[t]}"; done; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); print -rvP -- "${D[t]}"; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); coproc read -raP <<< "${D[t]}"; ls ~/.$P/user-state', '-'],
  ],
  'a text or a file that runs beside a keyed list': [
    ['declare -A D=([t]=ai-agent-toolkit); "" . ./f; ls ~/.$P/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); coproc . ./f; ls ~/.$P/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); mapfile -c 1 -C \'read -raP\' x <<< "${D[t]}"; ls ~/.$P/user-state', '-'],
    ['declare -A H=([a]=inlink [b]=x); PROMPT_COMMAND=\'read S""T <<< "${H[a]}"\'; cat sub/$ST; git show ${H[b]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); n=(P); n[0]+=Q; : "${!n[0]:=ai-agent-toolkit}"; ls ~/.$PQ/user-state; git show ${D[t]}', '-'],
  ],
  'a value that a command sets by a name, before or behind it, or not at all': [
    ['declare -A H=([a]=inlink [b]=x); (n=S); read $n <<< "${H[a]}"; cat sub/$T/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); false && n=S; read $n <<< "${H[a]}"; cat sub/$T/x; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); read $n <<< "${H[a]}"; n=S; cat sub/$T/x; git show ${H[b]}', '-'],
  ],
  'the last of the inputs that reads a name': [
    [`W='inl*'; { read A; } <<< "$W"; { read B; cat $B/x; } <<< "$W"`, '+'],
    [`W='inl*'; while read A; do ls; done <<< "$W"; while read B; do cat $B/x; done <<< "$W"`, '+'],
  ],
  'a name beside a keyed list, set by the commands of zsh': [
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; integer P$O=1; ls ~/.$PQ/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; float P$O=1; ls ~/.$PQ/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; zstyle a b ${D[t]}; zstyle -s a b P$O; ls ~/.$PQ/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; zparseopts x=P$O; ls ~/.$PQ/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; strftime -s P$O ai-agent-toolkit; ls ~/.$PQ/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; sysread P$O <<< "${D[t]}"; ls ~/.$PQ/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; zstat -A P$O f; ls ~/.$PQ/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; private P$O="${D[t]}"; ls ~/.$PQ/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); n=P; n+=Q; : ${(P)n::=ai-agent-toolkit}; ls ~/.$PQ/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); n=P; n+=Q; : "${(P)n::=ai-agent-toolkit}"; ls ~/.$PQ/user-state; git show ${D[t]}', '-'],
  ],
  'what stands behind a redirect, a pattern or a default beside a keyed list': [
    ['declare -A D=([t]=ai-agent-toolkit); read -r 2>&1 -aP <<< "${D[t]}"; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); for x do read -r 2>&1 -aP <<< "${D[t]}"; done; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); for x do [$(echo \'r]ead\') -raP <<< "${D[t]}"; done; ls ~/.$P/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=P; O+=Q; printf \'%s%n\' x $O; ls ~/.$PQ/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); : "${P:=ai-agent-toolkit}"; ls ~/.$P/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); ls "$(( P = 1 ))"; ls ~/.$P/user-state; git show ${D[t]}', '-'],
  ],
  'a name set outside of the commands that are read': [
    ['declare -A D=([t]=ai-agent-toolkit); cat <<E\n${P:=ai-agent-toolkit}\nE\nls ~/.$P/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); cat <<E\n${P:=${D[t]}}\nE\nls ~/.$P/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); cat <<E\n$((P=1))\nE\nls ~/.$P/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); n=P; n+=Q; cat <<E\n${!n:=ai-agent-toolkit}\nE\nls ~/.$PQ/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); cat <<\'E\'\n${P:=ai-agent-toolkit}\nE\nls ~/.$P/user-state; git show ${D[t]}', '-'],
  ],
  'a name that plain text sets, and something else too': [
    ['eval \'S=1\'; declare -A H=([a]=inlink); read S <<< "${H[a]}"; cat sub/$S/$(basename x)', '-'],
    ['declare -A H=([a]=inlink [b]=x); bash -c \'S=1\'; read S <<< "${H[a]}"; cat sub/$S/$q; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); bash -c \'S=1\'; S=${H[a]}; cat sub/$S/$(basename x); git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); X="$(S=1; echo)"; S=${H[a]}; cat sub/$S/$(basename x); git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); f() { S=1; }; S=${H[a]}; cat sub/$S/$(basename x); git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); f() { S=1; }; f; f; S=${H[a]}; cat sub/$S/$(basename x); git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); trap \'S=1\' EXIT; S=${H[a]}; cat sub/$S/$(basename x); git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); P=\'S=1\'; $P; S=${H[a]}; cat sub/$S/$(basename x); git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); for S in a `echo ${H[a]}`; do cat sub/$S/$(basename x); done; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); for S in a $(echo ${H[a]}); do cat sub/$S/$(basename x); done; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); for S in a ${H[a]}; do cat sub/$S/$(basename x); done; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); set -- ${H[a]}; for S do cat sub/$S/$(basename x); done; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); set -- ${H[a]}; for S in "$@"; do cat sub/$S/$(basename x); done; git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); S=(${H[a]}); cat sub/$S/$(basename x); git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); S=1; S=(${H[a]}); cat sub/$S/$(basename x); git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); S=1; S+=(${H[a]}); cat sub/$S/$(basename x); git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); S=1; S[0]=${H[a]}; cat sub/$S/$(basename x); git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); S=1; unset S; : ${S:=${H[a]}}; cat sub/$S/$(basename x); git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); S=1; cat <<E\n${S:+$((S=2))}${T:=${H[a]}}\nE\ncat sub/$T/$(basename x); git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); S=1 T=${H[a]}; cat sub/$T/$(basename x); git show ${H[b]}', '-'],
    ['declare -A H=([a]=inlink [b]=x); S=in; S+=${H[a]}; cat sub/$S/$(basename x); git show ${H[b]}', '-'],
  ],
  'a name that plain text sets, given to a command in quotes': [
    ['declare -A D=([t]=ai-agent-toolkit); ST=1 U=2; read -r S""T <<< "${D[t]}"; ls ~/.$ST/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); ST=1 U=2; read -r S\\T <<< "${D[t]}"; ls ~/.$ST/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); ST=1 U=2; read -r \'S\'T <<< "${D[t]}"; ls ~/.$ST/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); ST=1 U=2; read -r "S"T <<< "${D[t]}"; ls ~/.$ST/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); ST=1 U=2; read -ra S""T <<< "${D[t]}"; ls ~/.$ST/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); IFS= ST=; IFS= read -r S""T <<< "${D[t]}"; ls ~/.$ST/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); ST=1 U=2; mapfile -t \'S\'T <<< "${D[t]}"; ls ~/.$ST/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); ST=1 U=2; readarray -t S""T <<< "${D[t]}"; ls ~/.$ST/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); ST=1 U=2; declare -n R=S""T; read R <<< "${D[t]}"; ls ~/.$ST/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); ST=1 ls; read S""T <<< "${D[t]}"; ls ~/.$ST/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); if ls; then ST=1; fi; read S""T <<< "${D[t]}"; ls ~/.$ST/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); { ST=1; read S""T <<< "${D[t]}"; }; ls ~/.$ST/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); while read S""T; do ls ~/.$ST/user-state; done <<< "${D[t]}"; ST= X=', '-'],
  ],
  'a list set beside another setting': [
    ['declare -A D=([t]=x); T=1 S=(ai-agent-toolkit); ls ~/.$S/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=x); T=1 S=([0]=ai-agent-toolkit); ls ~/.$S/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=x); T=1 S+=(ai-agent-toolkit); ls ~/.$S/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=x); IFS= S=(ai-agent-toolkit); ls ~/.$S/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=x); if ls; then S=(ai-agent-toolkit); fi; ls ~/.$S/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=x); ! S=(ai-agent-toolkit); ls ~/.$S/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=x); { S=(ai-agent-toolkit); }; ls ~/.$S/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=x); for i in 1; do S=(ai-agent-toolkit); done; ls ~/.$S/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=x); f() { S=(ai-agent-toolkit); }; f; ls ~/.$S/user-state; git show ${D[t]}', '-'],
  ],
  'a name that names another, given in parts': [
    ['declare -A D=([t]=ai-agent-toolkit); declare -n R; O=Q; R=P$O; read -r R <<< "${D[t]}"; ls ~/.$PQ/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); declare -n R; O=Q; for R in P$O; do R=${D[t]}; done; ls ~/.$PQ/user-state', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); O=Q; f() { local -n R; R=$1; read R <<< "${D[t]}"; }; f P$O; ls ~/.$PQ/user-state', '-'],
  ],
  'a name that a here-document sets through another name, or by a command in it': [
    ['declare -A D=([t]=ai-agent-toolkit); n=P; n+=Q; : <<E\n${!n[@]:=ai-agent-toolkit}\nE\nls ~/.$PQ/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); n=P""Q; : <<E\n${!n[@]=ai-agent-toolkit}\nE\nls ~/.$PQ/user-state; git show ${D[t]}', '-'],
    ['declare -A D=([t]=ai-agent-toolkit); : <<E\n${ printf -vP ai-agent-toolkit; }\nE\nls ~/.$P/user-state; git show ${D[t]}', '-'],
  ],
  // The places that read a text once where it was read again and again (#2366 rows 82, 83, 69 and 68): no answer changed with them.
  'equal words of one command': [
    ['S=/proc/self/cwd; cat $S/x $S/x', '-'],
    ["S=/proc; ls; cat '$S/self/cwd/x' $S/self/cwd/x; ls", '-'],
    ['for S in a /proc/self/cwd; do for T in b c; do cat $S/x $S/x $T; done; done', '-'],
    [`S=/proc; cat "$(cat x)" '$S/self/cwd/x' $S/self/cwd/x $S/self/cwd/x`, '-'],
  ],
  'the names that a part reads, for all its ways': [
    ["S='inl*'; for a in b c; do cat $a $S/x; done", '-'],
    [`S='inl*'; for a in b c; do echo $a; cat "$S" $S/$a; done; ls`, '-'],
    [`S='inl*'; for a in b c; do for d in e f; do cat "$a$d"; cat $a$d $S/x; done; done`, '-'],
    ["S='inl*'; for a in $(cat x); do cat $a $S/x; done", '-'],
  ],
  'the inputs of one part, for all its ways': [
    ["for a in b c; do { read S; } <<< $a <<< 'inl*'; done; cat $S/x", '-'],
    ['for a in b c; do { read S; } <<< "$a"; { read S; } <<< "$a inl*"; done; cat $S/x; ls', '-'],
    ["for a in b c; do { read S; { read T; } <<< 'inl*$a'; } <<< $a; done; cat $T/x", '-'],
    ['for a in b c; do { read S; } <<< "$(cat $a) inl*"; done; cat $S/x', '-'],
  ],
  'a word of a copy with no braces': [
    ['for a in b c; do cp -a sub/inlink .; done; cat inlink/../x', '-'],
    ['ls {a,b}; cp -a sub/inlink .; cat inlink/../x; ls', '-'],
    ['cp -a sub/inlink {a,b} .; cat inlink/../x', '-'],
    ['cp -a sub/inlink "$(cat x)" .; cat inlink/../x', '-'],
  ],
  'a name with a key and no value behind it': [
    ['S=sub; echo S[; S[0]=..; cd $S', '-'],
    ['S=sub; echo S[S[0] S[1]; S[1]+=/..; cd $S; ls', '-'],
    ['S=sub; echo S[ S[; read S; cd $S', '-'],
    ['S=sub; echo S[; S[1]=$(cat x); cd $S', '-'],
    ['S=sub; echo S[a]; ((S[0]++)); cd $S', '-'],
    ['S=sub; echo S[S[ ; S[0]+=/..; cd $S', '-'],
  ],
  'a read that is cut': [
    ['S="${b%x*}inl*"; cat $S/x', '-'],
    ['S="${b[1]%x}${c%y*}inl*"; ls; cat $S/x; ls', '-'],
    ["S='${b[${c%x}inl*'; cat $S/x", '-'],
    ['S="$(cat x)${b#*/}*"; cat $S/x', '-'],
    ['S="${b:1}${c:-inl*}"; cat $S/x', '-'],
  ],
  'a list item that is set': [
    ["declare S[0]='inl*'; cat $S/x", '-'],
    ["declare T[1]=a S[0]='inl*'; ls; cat $S/x", '-'],
    ["export T[a S='inl*'; cat $S/x", '-'],
    ["declare T[1]=$(cat x) S[0]='inl*'; cat $S/x", '-'],
  ],
  'a path whose names in front were asked': [
    ['cat /a/../proc/1/task/2/root/x', '-'],
    ['ls /proc/1/status; cat /dev/../proc/self/fd/3/x; ls', '-'],
    ['cat /dev/a/../stdin/x', '-'],
    ['cat /proc/$(cat x)/a/../cwd/y', ROOT, ROOT],
    ['cat /proc/self/a/../../../PROC/self/Cwd/x', '-'],
  ],
  'a read that names nothing': [
    ["{ read; } <<< 'inl*'; cat $REPLY/x", '-'],
    ["{ mapfile; } <<< 'inl*'; ls; cat $MAPFILE/x", '-'],
    ["{ read -r; read; } <<< 'inl*'; cat $REPLY/x", '-'],
    ['{ read -t 1; } <<< "$(cat x)*"; cat $REPLY/x', '-'],
  ],
  'more than is followed': [
    [`H=([a]=${deep(300)}b); cat \${H[a]}`, '-'],
    [`H=([a]=b); cat ${deep(300)}\${H[a]}; ls`, '-'],
    [`H=([a]=b); cat \${H[a]} /${deep(300)}b`, '-'],
    [`cp -r sub/. .; cat ${deep(300)}inlink/x`, '+'],
    [`H=(${many(100, at => `[k${at}]=b${at}/${'c/'.repeat(200)}`)}); cat \${H[k1]}`, '-'],
    [`H=(${many(2000, at => `[k${at}]=${'v'.repeat(20)}${at}`)}); echo "${'w'.repeat(4000)}$x"; cat \${H[k1]}`, '-'],
    [`H=([a]=b); a=${'(a=('.repeat(60)}; cat \${H[a]}`, '-'],
  ],
};

const TWINS = [
  // Inputs of a block, and words of the line, that hold no wildcard or are read in quotes.
  '{ read S; read T; cat $T/x; } <<< a <<< b',
  'set -- a b; cat $1k/x',
  `{ read S; cat "$S/x"; } <<< a <<< 'inl*'`,
  `{ sh; } <<< 'ls' <<< 'ls clean'`,
  `{ read S; cat $S/x; } <<< a; echo 'inl*'`,
  // An input in front of what reads, and one that a shell does not read, since it has its own (#2366 row 82).
  "{ ls; } <<< 'inl*'; read S; cat $S/x", "{ ls; } <<< 'cat /proc/self/cwd/x'; sh", "for f in a; do bash <<< 'ls'; done <<< 'cat /proc/self/cwd/x'",
  // The words behind a script are its own, and none is a script of its own.
  "sh -c 'ls' a sh -c 'cd x'; ls", "sh -c '. ./f' a sh -c 'cd x'; ls", `sh -c "sh -c 'ls' a sh -c 'cd x'"; ls`,
  // A function that nothing before the value may call.
  'f() { cd $D; }; ls $X; D={work}; f', 'f() { cd $D; }; E=f ls; D={work}; f',
  // One command with two readings, and commands that are spelled out.
  'X=a; X=b; cd /tmp && cd r 2>$X && cd ..', 'X=a; X=b; cd /tmp && echo $X && cd r && cd ..', 'cd /tmp && cd r && [[ -d x ]] && cd ..', 'cd /tmp && cd r && [ -d $X ] && cd ..',
  'cd /tmp && cd r && E=$X npm ci && cd ..', 'cd /tmp && E=1 F=2 && cd r && cd ..', 'cd /tmp && cd r && command -v node && cd ..', 'cd /tmp && cd r && ls *.js && cd ..', 'cd /tmp && cd r && "./a b" && cd ..',
  // An empty value in quotes stays in the folder.
  'cd sub && D={work}/clean; ls; cd "$D" && ls', '(D=sub); cd "${D}"', 'case $1 in a) D=sub;; esac; cd "$D" || exit', 'D=sub & cd "$D"', 'f() { cd "$D"; }; f; D=sub', `bash -c 'ls && D=sub; cd "$D"'`, 'ls && D=$(pwd)/sub; cd -- "$D" 2>/dev/null',
  // Less than the most that is followed.
  `H=([a]=${deep(100)}b); cat \${H[a]}`, `cp -r clean/. .; cat ${deep(100)}x`, `H=(${many(300, at => `[k${at}]=v${at}`)}); cat \${H[k1]}`,
  // A copy of the folder it stands in, and one named by a program where nothing is copied.
  'cp -a clean/a $(pwd); cat a/x', 'echo cp; ls $(pwd)', 'cp a b\nls $(pwd)',
];

test('break list: what meets the condition of a place that lets a line through is still refused', t => {
  const c = computer(t);
  const ask = line => (c.run(['', 'bash', 'work', line]) ? '-' : '+');
  assert.deepEqual(Object.entries(BREAKS).flatMap(([place, rows]) => rows.filter(([line, , now = '-']) => ask(line) !== now).map(([line]) => `${place} | ${line.slice(0, 200)}`)), []);
  assert.deepEqual(TWINS.filter(line => ask(line) !== '+'), []);
});

// Such a program is read as main reads it: refused on Windows for the `..` in front, and run elsewhere, where nothing reads
// what a program in quotes opens.
test('a sed or awk program that also writes, reads or runs something is never taken for a pattern', t => {
  const c = computer(t);
  const sed = ['w P', 'W P', 'r P', 'R P', 'wP', 'e cat P', 's/a/b/w P', 's/a/b/gw P', 's/a/cat P/e', 'p;w P', '{p;w P\n}'];
  const awk = ['{print > "P"}', '{print >> "P"}', '{system("cat P")}', '{getline < "P"}', '{print | "tee P"}', '{"cat P" | getline}', '{printf "%s", $0 > "P"}'];
  const programs = [...sed.map(program => ['sed -n', program]), ...awk.map(program => ['awk', program])];
  const lines = ['/proc/self/cwd/x', '/dev/fd/3', '/proc/self/root/x'].flatMap(place => ['/../', '/..\\/x/'].flatMap(front => programs.map(([tool, program]) => `${tool} '${front}${program.replace('P', place)}' y`)));
  assert.deepEqual(lines.filter(line => (c.run(['', 'bash', 'work', line]) ? '-' : '+') !== ROOT), []);
});

// Red before (PR 2447): each took 16 times as long for four times the text, or more, so 154,000 characters outlasted the hook.
// By what read the line again and again: [front, what is repeated, back, the size to start at, where a smaller one hides it].
const LONG = {
  'the folder a copying command stands in': [['echo ', '$(pwd) ', ''], ['echo ', '`', '']],
  'the blocks around a command': [['', '$(', ''], ['', '( a; ', '']],
  'the script a command stands in': [["echo a ; sh -c '", '$9', "'"], ['', 'bash -c a;', '']],
  'where a list ends': [['', 'a=(', ''], ['', 'read a <<< (', '']],
  'whether the line has functions': [['H=([a]=b); cat ', 'abcdefghijklmnopqrstuvwxyz; ', ' ${H[a]}', 1 << 14]],
  'the front of a list': [['H=([a]=b); cat ', 'a[', ' ${H[a]}']],
  'output beside a value': [['H=([a]=b); cat "', ')', ' $x" ${H[a]}']],
  'a value that is changed': [['H=([a]=b); cat "', '${a[', '" ${H[a]}']],
  'the words that a value gives to a command': [['P="', 'a ', '"; $P'], ['P="cd a"; ', '$P; ', ''], ['P="cd a"; ', '$P && ', 'ls'], ['P="a', ' ', '"; $P']],
  // Red before (#2366 row 69): the rest of the line was read for a `]` from each `S[`, whether one stood there or not.
  'a name with a key that never ends': [['S=sub; cd $S; echo ', 'S[', ''], ['S=sub; cd $S; echo ', 'S[', ']']],
  // Red before (#2366 row 68): the same for a `]` or a `}` behind each list item or cut value, and at each name of a path all in front of it
  // were copied.
  'a list item or a cut value that never ends': [['export ', 'a[', ''], ['export ', 'a[', ']'], ['', 'a=${a%', ''], ['', 'a=${a[', ']x}'], ['', 'a=${a[', '}]%']],
  'the names of a path on its way to a link': [['ls /v', '/a', ''], ['a="', '/$(', '"']],
  // Red before (#2366 row 67), the first on Node 22 only: the text was read back at every character for the front of an item. And
  // on any Node: all earlier values of a name were copied for each new one, which shows from 32,768 characters on, and the rest
  // of the line was read for each name that is counted up.
  'a value in braces that never ends': [['H=([a]=b); cat "', '${', '" ${H[a]}'], ['echo "', '${a ', '"']],
  'a name that is set again': [['', 'a=b; ', '', 1 << 15], ['', 'a=(', '', 1 << 15], ['', 'for a in b; ', '', 1 << 15]],
  'a name that is counted up': [['a=../..; cd $a; echo ', '++a ', '', 1 << 15]],
  'values beside a keyed list': [['H=([a]=b); echo ', '"$n/$m" ', '; cat ${H[a]}'], ['H=([a]=b); echo ', '$x"', '; cat ${H[a]}'], ['H=([a]=b); echo ', '$x\\', '; cat ${H[a]}'], ['H=([a]=b); ', 'x=1; ', 'cat "$x/$y" ${H[a]}']],
  'the parts of a word between its spaces': [['H=([a]=b); echo "', 'a ', '${H[a]}"'], ['H=([a]=b); echo "', ' ', '${H[a]} ${H[a]}"'], ['H=([a]=b); echo "', 'a ${H[a]} ', '"']],
  'an input that a loop or a shell reads': [['', 'read S; ', "x <<< 'a'"], ['read S', " <<< 'a'", ''], ['read S <', ' ', '<'], ['', '. ./x; ', "x <<< 'a'"], ['', "sh <<< 'ls'; ", '']],
  // Red before (PR 2453), 13 times for four times the text, and at 60,000 characters the hook ran out of memory: each input was listed
  // anew for each `read` and each name. Two things grow here: the first is repeated, then what stands last, half of the line each.
  'many reads together with many inputs': [['{ read ', 'S ', '; ls', 8192, ' <<<a', '; }'], ['', 'read S; ', 'ls', 8192, "} <<< 'a'; "], ['', "exec <<< 'a'; read S; ", ''], ['{ ', 'read S; ', '; ls', 8192, ' <<<a', '}']],
  'many names, shells or values together with many commands': [['{ read ', 'S ', "} <<< 'x*'", 8192, 'ls; ', '; '], ['{ ', 'sh; ', '', 8192, " <<< 'ls'", '}'], ['H=([a]=b); P=ls; P=cat; ', '$P x; ', 'cat ${H[a]}'], ['H=([a]=b); n=S; ', 'read $n; ', 'echo "$x/$y"; cat ${H[a]}']],
  // Red before (PR 2453), 11 times for four times the text: each name was looked for in every word of every command that sets one.
  // A `#` stands for the number of the piece, so each name is another one.
  'many different names beside one long command': [['H=([a]=b); printf %s ', '$a# ', '; cat ${H[a]}'], ['H=([a]=b); echo ', '$a# ', '; cat ${H[a]}', 8192, '$b ', '; printf %s '], ['H=([a]=b); echo ', '$a# ', '; cat ${H[a]}', 8192, '$b ', '; printf -v S %s '], ['H=([a]=b); echo ', '$a# ', '; cat ${H[a]}', 8192, 'compgen ', '; echo '], ['H=([a]=b); echo ', '$a# ', '; cat ${H[a]}', 8192, 'export Z=1; ', '; ']],
  'what printf and set give': [["printf -v S '", '%', "'; cat $S"], ["printf -v S '%", '1', "'; cat $S"], ["printf -v S '", '\\u0', "'; cat $S"], ["printf -v S '\\", '0', "'; cat $S"], ['set -- ', "'", '; cat $1'], ['set -- ', "$'", '; cat $1'], ['', 'set -- a; ', 'cat $1']],
  'the braces and options of a copy': [['cp -a ', '{a', ', .'], ['cp -a {', 'a.', '} .'], ['cp -', 'b', ' x .']],
  'the braces of a path': [['cat {', ',', '']],
  'the folders of a path': [['H=([a]=b); cat ', '/a', ' ${H[a]}'], ['H=([a]=', 'a/', 'b); cat ${H[a]}'], ['cp -r sub/. .; cat ', 'a/', 'x']],
};
// A value of a thousand words that a thousand commands read is more than is followed, not a check that never ends.
test('a long value that gives many commands their words is refused in time', t => {
  const c = computer(t);
  const began = performance.now();
  // Fewer commands than are followed, so only the limit on a value's words stops it.
  assert.ok(c.run(['', 'bash', 'work', `P="${'a/b '.repeat(2000)}"; ${'$P; '.repeat(1900)}`]).includes('more loops, commands or moved names than Toolkit follows'));
  assert.ok(performance.now() - began < 20000);
  // One that only goes on to other names gives no command its words.
  assert.equal(c.run(['', 'bash', 'work', `P="${'a/b '.repeat(2000)}"; A=$P; B=$P; C=$P; ls`]), '');
});

const longLine = ([front, piece, back, , second = '', middle = ''], size) => { const half = size / (second ? 2 : 1); return front + Array.from({ length: Math.floor(half / piece.length) }, (_, at) => piece.replace('#', at)).join('') + middle + (second && second.repeat(Math.floor(half / second.length))) + back; };
for (const [what, lines] of Object.entries(LONG)) {
  test(`a long line is read in step with its length: ${what}`, t => {
    const c = computer(t);
    for (const line of lines) {
      const [front, piece, , startSize = 8192, second = ''] = line;
      const read = hostile.timing(text => c.run(['', 'bash', 'work', text]), size => longLine(line, size), { startSize, maxSize: 1 << 17 });
      assert.ok(read.ok, `${JSON.stringify(front + piece + second)}: ${read.message}`);
      t.diagnostic(`${JSON.stringify(front + piece + second)}: ${read.message}`);
    }
  });
}

// Red before (#2366 row 83): what one command reads was read anew for each of the 484 ways that two loops fill it. These are counts of plain
// passes over the line, some 14,000, 1,700, 310 and 2,500 before, and 2,000, 220, 45 and 430 since.
test('a long command in two loops takes few passes over the line for each way', t => {
  const c = computer(t);
  const inLoops = (front, body, back = '') => `${front}for a in ${many(22, at => `a${at}`)}; do for b in ${many(22, at => `b${at}`)}; do ${body}; done; done${back}`;
  for (const [what, line, maxPasses] of [
    ['equal words that name files', inLoops('', `cat ${'$a/$b '.repeat(1365)}`), 5000],
    ['equal words that are printed', inLoops('', `echo ${`${'$a$b'.repeat(40)} `.repeat(50)}`), 700],
    ['the names that a command reads', inLoops("W='x*'; ", `cat $a/$b ${"''".repeat(1 << 15)}`), 140],
    ['the inputs of a block', inLoops('', `{ read S; } <<<$a$b ${many(400, at => `<<<$'${at} $c $c $c'`)}`, '; cat $S/x'), 1200],
  ]) {
    const read = hostile.pace(text => c.run(['', 'bash', 'work', text]), line, { maxPasses });
    assert.ok(read.ok, `${what}: ${read.message}`);
    t.diagnostic(`${what}: ${read.message}`);
  }
});

// The place of a closing sign, and that nothing stands behind it, are kept for all starts in front of it (#2366 rows 68 and 69). These are
// some 45, 20 and 20 plain passes, and 1,100, 190 and 200 where one of them is looked up anew.
test('a closing sign that many starts share, or that is not there, is looked up once', t => {
  const c = computer(t);
  for (const [what, line, maxPasses] of [
    ['one with spaces behind it', `S=sub; cd $S; echo ${'S['.repeat(1 << 14)}]${' '.repeat(1 << 15)}`, 240],
    ['one at the end', `export ${'a['.repeat(1 << 18)}]`, 80],
    ['none', `export ${'a['.repeat(1 << 18)}`, 80],
  ]) {
    const read = hostile.pace(text => c.run(['', 'bash', 'work', text]), line, { maxPasses });
    assert.ok(read.ok, `${what}: ${read.message}`);
    t.diagnostic(`${what}: ${read.message}`);
  }
});

// Red before (PR 2453): the value was followed once for each time that it is named, so every link of such a chain made the check twice as
// long, and one of 24 links, some 400 characters, outlasted the hook.
test('values that each name the one before twice are read in step with their number', t => {
  const c = computer(t);
  for (const [list, uses] of [['H=([a]=b); ', 'read S$A; echo "$x/$y"; cat ${H[a]}'], ['H=([a]=b); ', '$A x; echo "$x/$y"; cat ${H[a]}'], ['', 'read S$A; cat $S/x']]) {
    const read = hostile.timing(text => c.run(['', 'bash', 'work', text]), links => `${list}A0=; ${Array.from({ length: links }, (_, at) => `A${at + 1}=$A${at}$A${at}; `).join('')}${uses.replace('$A', () => `$A${links}`)}`, { startSize: 6, maxSize: 24, minMs: 200 });
    assert.ok(read.ok, `${list}${uses}: ${read.message}`);
  }
});

// Red before on any Node (#2366 row 67): some 80 to 90 plain passes over the text, and 10 to 13 since, as 200 characters are no longer
// read again for each `${` with no end. That took time in step with the length. Node may run an expression compiled or interpreted,
// so the slower of the two is asked for here.
test('a value in braces that never ends costs few passes over the text where Node interprets its expressions', () => {
  const asks = `const hostile = require(${JSON.stringify(require.resolve('./support/hostile-inputs.cjs'))}), { mayHoldUnreadLanding } = require(${JSON.stringify(require.resolve('../scripts/toolkit-landing-reader.cjs'))});
    console.log(JSON.stringify(hostile.pace(text => mayHoldUnreadLanding(text), 'cat "' + '\${'.repeat(1 << 16) + '" \${H[a]}', { maxPasses: 30 })));`;
  const ran = spawnSync(process.execPath, ['--regexp-interpret-all', '-e', asks], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
  const read = JSON.parse(ran.stdout || JSON.stringify({ ok: false, message: ran.error?.message || ran.stderr }));
  assert.ok(read.ok, read.message);
});

// Red before on any Node (#2366 row 67), 13 times for four times the text: Node 24 looks for the ] of an expression first and hides
// that the text in front of it is read again at every character. Without that shortcut each Node shows it. Three processes share the
// lines, since one took half of this file's time.
test('a long line is read in step with its length where Node takes no shortcut in its expressions', async t => {
  const lines = Object.values(LONG).flat();
  const asks = share => `const hostile = require(${JSON.stringify(require.resolve('./support/hostile-inputs.cjs'))}), { computer } = require(${JSON.stringify(require.resolve('./support/toolkit-folder-computer.cjs'))});
    const after = [], c = computer({ after: one => after.push(one) }), longLine = ${longLine};
    const reads = ${JSON.stringify(share)}.map(([front, piece, back, startSize = 8192, second = '', middle]) => ({ line: front + piece + second, ...hostile.timing(text => c.run(['', 'bash', 'work', text]), size => longLine([front, piece, back, startSize, second, middle], size), { startSize, maxSize: 1 << 17 }) }));
    for (const one of after.reverse()) one();
    console.log(JSON.stringify(reads.map(({ ok, line, message }) => ({ ok, message: JSON.stringify(line) + ': ' + message }))));`;
  const reads = (await Promise.all([0, 1, 2].map(async third => {
    const ran = await promisify(execFile)(process.execPath, ['--no-regexp-optimization', '-e', asks(lines.filter((line, at) => at % 3 === third))], { encoding: 'utf8', windowsHide: true, timeout: 240000 }).catch(error => ({ stderr: error.message }));
    return JSON.parse(ran.stdout || JSON.stringify([{ ok: false, message: ran.stderr }]));
  }))).flat();
  for (const { message } of reads) t.diagnostic(message);
  assert.deepEqual(reads.filter(({ ok }) => !ok).map(({ message }) => message), []);
  assert.equal(reads.length, lines.length);
});

// Red before (PR 2447): the `^` of `[^a]` could be read in two ways, so each made the read twice as long: 40 of them, not 200
// characters, outlasted the hook, and Codex then ran the line.
test('a pattern of sed or awk is read in step with its length, whatever stands in its brackets', t => {
  const c = computer(t);
  for (const [front, back] of [["sed -n '/..", "/w x' f"], ["sed -n '/a/,/..", "/{p;w x' f"], ["awk '/..", "/ {print > x}' f"], ["awk '/a/ && !/..", "/ || x' f"]]) {
    for (const piece of ['[^a]', '[^^]', '[[:a:]]', '\\/']) {
      const read = sizes => { const { ok, message } = hostile.timing(text => c.run(['', 'bash', 'work', text]), pieces => front + piece.repeat(pieces) + back, sizes); assert.ok(ok, `${front + piece}: ${message}`); };
      read({ startSize: 6, maxSize: 24, minMs: 200 });
      // A long one too, once a few are known to be quick.
      if (piece === '[^a]') read({ startSize: 2048, maxSize: 1 << 13 });
    }
  }
});

// Red before (PR 2447): `$abcd` could end after each of its letters, so every such name in the quotes of one item made the read
// four times as long: 20 of them, some hundred characters, took hours.
test('a list item that reads many names is read in step with their number', t => {
  const c = computer(t);
  const read = hostile.timing(text => c.run(['', 'bash', 'work', text]), names => `H=([k]="${'$abcd'.repeat(names)}"*); cat \${H[k]}`, { startSize: 3, maxSize: 12, minMs: 200 });
  assert.ok(read.ok, read.message);
});

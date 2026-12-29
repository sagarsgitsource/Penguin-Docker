// Explains a Dockerfile line by line, using the words that are really on the line.
// DOCS: [what it is for, example, when it acts, what it adds to the image]
const DOCS = {
  FROM: ['Chooses the image you start from. Every Dockerfile begins with it.', 'FROM node:24-alpine', 'build', 'the base layers'],
  WORKDIR: ['Sets the directory for the lines after it and for the running container. Makes the directory if it is missing.', 'WORKDIR /app', 'build', 'a tiny layer'],
  COPY: ['Copies files from your folder, or from another stage, into the image.', 'COPY package*.json ./', 'build', 'a layer with the files'],
  RUN: ['Runs a command while the image is being built, and keeps the files it changes.', 'RUN npm install', 'build', 'a layer with the changes'],
  CMD: ['The command a container runs when it starts. Only the last CMD counts, and `docker run image other-command` replaces it.', 'CMD ["node", "server.js"]', 'run', 'a setting'],
  ENTRYPOINT: ['The fixed part of the start command. CMD, or the words after the image name in `docker run`, are added behind it.', 'ENTRYPOINT ["python", "tool.py"]', 'run', 'a setting'],
  ENV: ['Sets an environment variable for the rest of the build and for every container.', 'ENV PORT=3000', 'both', 'a setting'],
  ARG: ['A variable that exists only during the build. Change it with `--build-arg`.', 'ARG VERSION=1.0', 'build', 'nothing in the container'],
  EXPOSE: ['Notes which port the program listens on. It opens nothing: `docker run -p` does that.', 'EXPOSE 3000', 'note', 'a setting'],
  USER: ['Switches from root to a safer user, for the lines after it and for the container.', 'USER node', 'both', 'a setting'],
  VOLUME: ['Marks a directory whose data should live outside the container. Naming a volume with `-v` at run time is usually clearer.', 'VOLUME /data', 'run', 'a setting'],
  ADD: ['Like COPY, but it can also download addresses and unpack local tar files. Prefer COPY when you only copy.', 'ADD https://example.com/data.json /app/', 'build', 'a layer with the files'],
  LABEL: ['Attaches notes such as the author or version. Read them with `docker inspect`.', 'LABEL version="1.0"', 'note', 'a setting'],
  HEALTHCHECK: ['A command Docker runs now and then to see whether the container is still working.', 'HEALTHCHECK CMD wget -qO- localhost:3000 || exit 1', 'run', 'a setting'],
  SHELL: ['Changes which shell runs the plain-text form of RUN and CMD. Mostly used for Windows images.', 'SHELL ["/bin/bash", "-c"]', 'build', 'a setting'],
  STOPSIGNAL: ['Which signal `docker stop` sends to the program.', 'STOPSIGNAL SIGINT', 'run', 'a setting'],
  ONBUILD: ['Keeps an instruction for later: it runs when someone else builds FROM this image.', 'ONBUILD COPY . /app', 'later', 'a setting'],
  MAINTAINER: ['The old way to name the author. Use LABEL instead.', 'LABEL maintainer="pip@ice.example"', 'note', 'a setting'],
};
const WHEN = { build: 'Acts during docker build', run: 'Acts when a container starts', both: 'Acts in the build and in the container', note: 'Only a note', later: 'Acts in a later build' };

const cmdParts = s => {
  const K = [[/^npm (install|i)\b/, 'downloads the packages listed in `package.json` into `node_modules`'], [/^npm ci\b/, 'installs exactly the versions in `package-lock.json`, so every build is the same'], [/^npm run (\S+)/, m => `runs the \`${m[1]}\` script from \`package.json\``], [/^pip install/, 'downloads the Python packages'], [/^apt-get update/, 'fetches the list of packages. A fresh image has none'], [/^apt-get install/, m => `installs ${s.match(/install\s+(.*?)(&&|$)/)?.[1].split(/\s+/).filter(x => x && x[0] !== '-').map(x => `\`${x}\``).join(', ') || 'packages'} on Debian or Ubuntu`], [/^apk add/, 'installs packages on Alpine Linux'], [/^go build/, 'compiles the Go code into one program file'], [/^rm -rf \/var\/lib\/apt\/lists/, 'deletes the package lists in the same layer, so they never take up space'], [/^rm\b/, 'deletes files. This only saves space for files made in the same RUN'], [/^mkdir/, 'makes a directory'], [/^(adduser|useradd)/, 'makes a new user, so the program need not run as root'], [/^(addgroup|groupadd)/, 'makes a new group'], [/^chown/, 'gives the files to another user'], [/^chmod/, 'changes who may read or run the files'], [/^echo.*>/, 'writes text into a file'], [/^cd\b/, 'changes directory, but only until the end of this RUN. Use WORKDIR to make it last'], [/^(curl|wget)/, 'downloads something']];
  const F = { '--omit=dev': 'leaves out packages needed only by developers', '--no-cache-dir': 'does not keep downloaded files, for a smaller layer', '--no-cache': 'does not keep the package index, for a smaller layer', '-y': 'answers yes to every question, because nobody is there to type', '--no-install-recommends': 'skips the optional extras', '-r': 'reads the list from a file' };
  return s.split(/&&|;/).map(x => x.trim()).filter(Boolean).flatMap(c => { const k = K.find(([r]) => r.test(c)), m = k && k[0].exec(c); return [[c.length > 46 ? c.slice(0, 45) + '…' : c, k ? (typeof k[1] === 'function' ? k[1](m) : k[1]) : 'runs this command in the shell'], ...Object.keys(F).filter(f => c.split(/\s+/).includes(f)).map(f => [f, F[f]])]; });
};
const argvParts = (i, what) => i.list ? [['[ ]', `the exact form: Docker starts \`${i.list[0] || ''}\` itself, so it receives the stop signal`], [json(i.list), what(i.list.join(' '))]] : [[i.args, what(i.args)], ['no [ ]', 'the shell form: Docker starts `/bin/sh -c` first. The stop signal may not reach your program, so the list form is better']];

// One line -> { parts: [[text, meaning]], why, warn }
function explain(i, all, files = {}) {
  const k = all.indexOf(i), before = all.slice(0, k), start = before.map(x => x.op).lastIndexOf('FROM'), stage = before.slice(Math.max(0, start)), froms = all.filter(x => x.op === 'FROM');
  const wdOf = l => l.filter(x => x.op === 'WORKDIR').reduce((d, x) => norm(d, x.args), '/'), wd = wdOf(stage), base = (all.slice(0, k + 1).filter(x => x.op === 'FROM').pop()?.args || '').split(/\s/)[0], isLast = i.op === 'FROM' && froms[froms.length - 1] === i;
  const p = []; let why = '', warn = '';
  if (!i.known) { const near = INSTR.find(x => x[0] === i.op[0] && Math.abs(x.length - i.op.length) < 2 && [...i.op].filter(c => x.includes(c)).length >= x.length - 1); return { parts: [[i.op, 'not a Dockerfile instruction']], why: '', warn: near ? `Did you mean \`${near}\`?` : 'Each line must start with an instruction such as `FROM`, `COPY` or `RUN`.' }; }
  if (!i.args.trim()) return { parts: [[i.op, DOCS[i.op][0]]], why: `For example: \`${DOCS[i.op][1]}\``, warn: 'This line is not finished yet.' };
  switch (i.op) {
    case 'FROM': {
      const m = /^(\S+)(?:\s+as\s+(\S+))?/i.exec(i.args), prev = before.find(x => x.op === 'FROM' && new RegExp(`\\sas\\s+${m[1].replace(/\W/g, '\\$&')}$`, 'i').test(x.args)), [n, t] = splitRef(m[1]);
      if (prev) p.push([m[1], 'continues from the stage with this name, higher up in this file']);
      else if (n === 'scratch') p.push(['scratch', 'a completely empty image: no shell and no tools. It suits a single compiled program']);
      else { p.push([n, `the image to start from${HUB[n] ? `: ${HUB[n].about}` : ''}. It comes from Docker Hub`]); p.push([m[1].includes(':') ? ':' + t : 'no tag', !m[1].includes(':') || t === 'latest' ? 'means `latest`, which can change under you' : `the version${/alpine/.test(t) ? ', built on tiny Alpine Linux' : /slim/.test(t) ? ', with only the essentials included' : ''}`]); if (!m[1].includes(':') || t === 'latest') warn = 'Write a version, such as `' + (n === 'node' ? 'node:24-alpine' : n === 'python' ? 'python:3.14-slim' : n + ':' + (Object.keys(HUB[n]?.tags || {}).find(x => /\d/.test(x)) || '1.0')) + '`, so the same file builds the same image next year.'; if (HUB[n] && !HUB[n].tags[t]) warn = `The pretend Docker Hub in this game has no \`${n}:${t}\`. It has: ${Object.keys(HUB[n].tags).map(x => `\`${x}\``).join(', ')}.`; }
      if (m[2]) p.push([`AS ${m[2]}`, 'names this stage, so a later stage can copy files out of it']);
      why = froms.length > 1 ? (isLast ? 'This is the last FROM, so only what follows ends up in your image. Everything from the earlier stages is left behind.' : 'This stage is a workshop. Its tools and leftovers do not reach the final image.') : 'You do not build a computer from nothing. You take one where the hard part is done, and add your files on top.';
      break;
    }
    case 'WORKDIR': p.push([i.args, `the directory to work in${i.args[0] === '/' ? '' : `, inside \`${wd}\``}. Docker makes it if it is missing`]); why = `From here on, \`.\` means \`${norm(wd, i.args)}\` inside the image. A shell you open in the container starts here too.`; if (i.args[0] !== '/') warn = 'Start with `/`, so nobody has to work out where this ends up.'; break;
    case 'COPY': case 'ADD': {
      const a = i.list ? i.list.slice() : i.args.split(/\s+/), d = a.length > 1 ? a.pop() : null;
      if (i.flags.from) p.push([`--from=${i.flags.from}`, all.some(x => x.op === 'FROM' && new RegExp(`\\sas\\s+${String(i.flags.from).replace(/\W/g, '\\$&')}$`, 'i').test(x.args)) ? `takes the files from the \`${i.flags.from}\` stage above, not from your folder` : `takes the files from the image \`${i.flags.from}\``]);
      if (i.flags.chown) p.push([`--chown=${i.flags.chown}`, 'makes this user the owner of the copied files']);
      for (const s of a) p.push([s, s === '.' ? (i.flags.from ? 'everything in the working directory' : 'everything in your folder, except what `.dockerignore` lists') : /[*?]/.test(s) ? `every file that fits the pattern${s === 'package*.json' ? ': `package.json`, and `package-lock.json` if there is one' : ''}` : i.flags.from ? 'the file or directory to take' : /^https?:/.test(s) ? 'an address to download' : 'the file or directory in your folder']);
      if (d) p.push([d, `where it goes in the image: \`${norm(wd, d)}\`${/\/$|^\.$/.test(d) ? ', a directory' : ''}`]); else warn = `${i.op} needs two things: what to copy, and where to put it.`;
      const next = all.slice(k + 1).find(x => x.op === 'RUN' || x.op === 'COPY');
      if (i.flags.from) why = 'This is the trick of a multi-stage build: take only the finished result and leave the tools behind.';
      else if (a.some(s => /package|requirements|go\.mod/.test(s)) && next?.op === 'RUN') why = 'Copying the package list alone, before the rest of the code, keeps the slow install step cached. It runs again only when the list changes.';
      else why = 'The image cannot see your folder. Only copied files are inside. If one of them changes, this layer and every layer after it are built again.';
      if (!i.flags.from && a.includes('.') && all.slice(k + 1).some(x => x.op === 'RUN' && /^(npm (i|ci|install)|pip install)/.test(x.args)) && !before.slice(start).some(x => x.op === 'COPY' && /package|requirements/.test(x.args))) warn = 'Every small code change makes the install below run again. Copy the package list first, install, and then copy the rest.';
      if (!i.flags.from && a.includes('.') && !files['.dockerignore'] && Object.keys(files).some(f => /^(node_modules\/|\.env$|\.git\/)/.test(f))) warn = 'Your folder holds files that do not belong in an image, such as `node_modules` or `.env`. List them in a `.dockerignore` file.';
      break;
    }
    case 'RUN': p.push(...(i.list ? [[json(i.list), 'runs exactly this program, without a shell']] : cmdParts(i.args))); why = 'This happens **once, during the build**, not each time a container starts. The files it changes become a new layer.'; if (/apt-get install/.test(i.args) && !/apt-get update/.test(i.args)) warn = 'Put `apt-get update &&` in front, in the same RUN. Otherwise an old cached list may be used.'; else if (/apt-get install/.test(i.args) && !/-y|--yes/.test(i.args)) warn = 'Add `-y`. Nobody is there to answer the question, so the build would stop.'; else if (/apt-get install/.test(i.args) && !/rm -rf \/var\/lib\/apt/.test(i.args)) warn = 'End with `&& rm -rf /var/lib/apt/lists/*` to save about 20 MB.'; else if (/^cd \S+$/.test(i.args)) warn = 'This has no effect on the next line. Use `WORKDIR`.'; else if (/apt-get/.test(i.args) && /alpine/.test(base)) warn = 'Alpine Linux has no `apt-get`. Use `apk add`.'; else if (/^(node|npm start|python) ?\S*\.?(js|py)?$/.test(i.args) && !/build|install/.test(i.args)) warn = 'A server started here would block the build. To start it in the container, use `CMD`.'; break;
    case 'CMD': case 'ENTRYPOINT': p.push(...argvParts(i, c => i.op === 'CMD' && stage.some(x => x.op === 'ENTRYPOINT') ? `is added behind the ENTRYPOINT, giving \`${asArgv(stage.filter(x => x.op === 'ENTRYPOINT').pop()).join(' ')} ${c}\`` : `the command to start: \`${c}\``)); why = i.op === 'CMD' ? 'Nothing runs during the build. This is only remembered, and starts with every `docker run`. When this program ends, the container stops.' : 'Use it when the image is a tool that always runs the same program. Words after the image name in `docker run` are passed to it.'; if (all.slice(k + 1).filter((x, q, r) => !r.slice(0, q + 1).some(y => y.op === 'FROM')).some(x => x.op === i.op)) warn = `There is another ${i.op} below. Only the last one counts.`; else if (/^\[/.test(i.args) && !i.list) warn = 'This is not a valid list. Use double quotes and commas: `["node", "server.js"]`.'; break;
    case 'ENV': for (const [a, v] of pairs(i.args)) p.push([a, 'the name of the variable'], [v, 'its value. Change it for one container with `docker run -e ' + a + '=...`']); why = 'Programs read these to learn their settings, so one image can run in different places.'; if (/PASS|SECRET|TOKEN|KEY/i.test(i.args.split('=')[0])) warn = 'Never put a secret in an image. Anyone who has the image can read it. Give it with `docker run -e` or `--env-file`.'; break;
    case 'ARG': { const [a, v] = i.args.split('='); p.push([a, 'the name of the build variable. Use it as `$' + a + '`']); if (v !== undefined) p.push([v, 'the value when nobody gives another']); why = `Change it for one build with \`docker build --build-arg ${a}=...\`. It is gone when the container runs.`; if (/PASS|SECRET|TOKEN|KEY/i.test(a)) warn = 'Build variables can be read in the image history. Do not use them for secrets.'; break; }
    case 'EXPOSE': p.push([i.args, 'the port the program inside listens on']); why = `It is a note for people and tools. To reach the port you still need \`docker run -p 8080:${parseInt(i.args) || 80}\`.`; break;
    case 'USER': p.push([i.args, i.args === 'node' ? 'a user that the node images already have' : 'the user to become']); why = 'If someone breaks into the program, they are not root. Put it after the installs, since those need root.'; if (i.args !== 'root' && i.args !== 'node' && !/^\d/.test(i.args) && !stage.some(x => x.op === 'RUN' && /adduser|useradd/.test(x.args))) warn = `Make this user first, with \`RUN adduser -D ${i.args}\` on Alpine or \`RUN useradd ${i.args}\` on Debian.`; if (all.slice(k + 1).some(x => x.op === 'RUN' && /apt|apk/.test(x.args))) warn = 'A later RUN installs system packages, which needs root. Move USER below it.'; break;
    case 'LABEL': for (const [a, v] of pairs(i.args)) p.push([a, 'the name of the note'], [v, 'its text']); why = 'It changes nothing about how the image runs.'; break;
    case 'HEALTHCHECK': p.push([i.args, 'the check. Exit code 0 means healthy']); why = '`docker ps` then shows healthy or unhealthy beside the container. This game only remembers the check and does not run it.'; break;
    default: p.push([i.args, 'the value']); why = DOCS[i.op][0];
  }
  return { parts: p, why, warn };
}

// Manual entries for the reference and for --help: [what it does, usage, example]
const REF = {
  run: ['Make a container from an image and start it', 'docker run [OPTIONS] IMAGE [COMMAND]', 'docker run -d -p 8080:80 --name web nginx'],
  ps: ['List running containers. -a adds the stopped ones', 'docker ps [-a] [-q]', 'docker ps -a'],
  logs: ['Show what the program in a container has printed', 'docker logs [--tail N] [-f] CONTAINER', 'docker logs --tail 5 web'],
  stop: ['Ask a container to stop. It is kept, with its files', 'docker stop CONTAINER', 'docker stop web'],
  start: ['Start a stopped container again', 'docker start CONTAINER', 'docker start web'],
  restart: ['Stop and start a container', 'docker restart CONTAINER', 'docker restart web'],
  kill: ['Stop a container at once, without asking', 'docker kill CONTAINER', 'docker kill web'],
  pause: ['Freeze a container. unpause wakes it', 'docker pause CONTAINER', 'docker pause web'],
  rm: ['Delete a container. -f also stops it first', 'docker rm [-f] CONTAINER', 'docker rm -f web'],
  exec: ['Run a command inside a running container', 'docker exec [-it] CONTAINER COMMAND', 'docker exec -it web sh'],
  cp: ['Copy files between a container and your folder', 'docker cp CONTAINER:PATH DEST', 'docker cp web:/etc/hosts .'],
  inspect: ['Show every detail of a container or image', "docker inspect [-f '{{.Field}}'] NAME", "docker inspect -f '{{.State.Status}}' web"],
  diff: ['Show files a container has added, changed or deleted', 'docker diff CONTAINER', 'docker diff web'],
  stats: ['Show processor and memory use', 'docker stats', 'docker stats --no-stream'],
  rename: ['Give a container another name', 'docker rename OLD NEW', 'docker rename web site'],
  pull: ['Download an image from Docker Hub', 'docker pull IMAGE[:TAG]', 'docker pull nginx:alpine'],
  images: ['List the images on this computer', 'docker images [NAME]', 'docker images'],
  build: ['Build an image from a Dockerfile', 'docker build -t NAME[:TAG] [-f FILE] [--target STAGE] [--build-arg A=B] .', 'docker build -t igloo:1.0 .'],
  history: ['Show the layers of an image and their sizes', 'docker history IMAGE', 'docker history igloo'],
  tag: ['Give an image another name', 'docker tag IMAGE NEW_NAME[:TAG]', 'docker tag igloo penguin/igloo:1.0'],
  rmi: ['Delete an image', 'docker rmi IMAGE', 'docker rmi nginx'],
  login: ['Sign in to Docker Hub', 'docker login', 'docker login'],
  push: ['Upload an image to Docker Hub', 'docker push USER/IMAGE[:TAG]', 'docker push penguin/igloo:1.0'],
  volume: ['Manage volumes, which keep data when containers are deleted', 'docker volume create|ls|inspect|rm|prune', 'docker volume create notes'],
  network: ['Manage networks, where containers find each other by name', 'docker network create|ls|connect|inspect|rm', 'docker network create ice'],
  compose: ['Run several containers from one file, compose.yaml', 'docker compose up|down|ps|logs|build', 'docker compose up -d'],
  system: ['See and free disk space', 'docker system df|prune', 'docker system prune'],
};
const FLAGREF = [['-d', 'detached: run in the background and give the prompt back'], ['-p 8080:80', 'port 8080 on your computer leads to port 80 in the container'], ['--name web', 'choose the name yourself'], ['-it', 'connect your keyboard and screen, for a shell'], ['--rm', 'delete the container when it stops'], ['-e KEY=value', 'set an environment variable'], ['-v notes:/data', 'keep /data in the volume called notes'], ['-v .:/app', 'show your own folder inside the container'], ['--network ice', 'join a network'], ['-m 256m', 'limit the memory']];

# Penguin docker

A browser game for learning Docker, from running a container to writing your own Dockerfile.
The sister of [Penguin shell](https://github.com/sagarsgitsource/Penguin-shell) and [Penguin git](https://github.com/sagarsgitsource/Penguin-git).

- **Watch**: an animated film in 22 steps, from a first container to building, changing and rebuilding an image
- **Write line by line**: type a line, press Enter, and see at once what it does: the layer, the files inside the image, and where you are
- **Workshop**: a guided walk in 8 steps through the daily work: build, run, visit, change the code, build again, swap the container. Five kinds of app, or your own Dockerfile, with every line explained
- 63 challenges in 8 chapters: containers, images, Dockerfiles, repairs, volumes, networks, Compose and a final exam
- A live picture of Docker Hub, your folder, images and their layers, containers, and a browser
- Solved challenges come back for review from memory: after 10 minutes, then 1, 3, 7, 16 and 35 days
- Everything is simulated, so nothing you type can touch your real files or containers

## Play

Open `index.html` in a browser. There is nothing to install. Progress is saved in your own browser.

## How it is built

| File | What it does |
| --- | --- |
| `sh.js` | the small shell used on the computer, in containers and by `RUN` |
| `docker.js` | images, layers, the build cache, containers, volumes, networks, Compose |
| `explain.js` | the line by line explanations and the command reference |
| `levels.js` | the challenges, the film and the workshop recipes |
| `live.js` | the lessons and the picture for writing line by line |
| `stage.js`, `game.js`, `index.html` | the animated picture and the page |
| `review.js` | shared with the sister games |

Not included: heredocs in Dockerfiles, `RUN --mount`, running health checks, and Swarm. Sizes and ids are approximate.

## Add a challenge

Copy a block in `levels.js`, give it a new `id`, and change the task, files, answer and check.

## Run the tests

    node --test test/*.test.js

Needs Node 22 or newer. The tests solve every challenge, play the film and build every recipe.
# Penguin-Docker

---
week: 1
phase: 1
title: K3s basics, day by day
short: K3s basics
cluster: lab-k3s
summary: Create the private `k8s-lab` repo, install K3s on Rocky Linux 10, then work through pods, Deployments, Services, Ingress, config, probes, storage and a small app with a database, committing at the end of every day.
lede: By day 7 you'll have a single-node K3s cluster on Rocky Linux 10 running a small web app with a database, all defined in the private `k8s-lab` repo you create on day 0, and you can rebuild it from scratch in minutes.
links: labdoc k3s kdocs
---
Eight sessions, Days 0 to 7, of about 1.5 to 2 hours an evening. If Kubernetes is new to you, expect the first pass to take longer, and that is fine. Day 0 is shorter. Each day has the same shape: **Learn** (plain-English explanation, read it first), **Do** (steps, each with what you should see), then **Check yourself** (questions with answers hidden until you click).

:::note
**Before you start, have these ready.** This week assumes you can use a Linux terminal (cd, ls, a text editor such as nano or vim) and have used containers a little, for example with Podman. It does not assume you know anything about Kubernetes or git.
- **A Rocky Linux 10 machine** that you can log into and run `sudo` on. A spare PC, a laptop or a VM all work. 4 GB of RAM and 20 GB of free disk is enough for this week, and the [Homelab baseline](#baseline) page lists the sizes for the whole course. For now, read only its first section, "The host and the three clusters", and skip the rest until later weeks.
- **A free GitHub account** (or another git host), because Day 0 pushes your work there.
- **An internet connection** on that machine, because it downloads K3s and container images.
- **A second device with a browser** is handy from Day 4, but the same machine works too.
:::

#### How to read these pages
- Code blocks are commands to type in the terminal. Do not type a leading `$`. Anything after a `#` on a line is a comment for you, not part of the command.
- Names like `you@example.com` or `you` in a URL are placeholders. Replace them with your own.
- **If a day needs you to read something on another website, it says so in a box at the top of the day, in bold.** Links at the bottom of a day are extra reading, never required.
- Where a step shows "you should see", your output will not match character for character: names, ages and random letters differ. If the *meaning* is different, stop and use the troubleshooting hints before carrying on.
- I have written the expected output from how the tools behave, but not every command has been run end to end on a real lab. If something differs from the page, the page may be wrong. Note it in `notes/mistakes.md`.

### This week's git habit
- Day 0 creates the private `k8s-lab` repo, with secrets kept out from the first commit.
- Every day ends with a commit on `main`, using a message such as `feat(week-01): nginx deployment and service`.
- Save every manifest under `phase-01-foundations/week-01/` and never leave one only in `/tmp`.
- Never commit a real Secret: create those with `kubectl` and keep them out of the repo.

### Four rules for the week
1. Type every manifest by hand after the first time you see it. Copy-pasting teaches very little.
2. Break things on purpose, then read `kubectl describe` and the pod events to find out why.
3. Commit your work to the `k8s-lab` repo at the end of each day, starting with the repo itself on day 0.
4. Keep the official Kubernetes docs and the K3s docs open as your reference, but you should not need them to follow the days.

## Day 0: Create the k8s-lab repo
Goal: A private repo with the course layout, with secrets kept out from the first commit, ready to hold everything you build from Day 1 onwards. Allow about 1 hour.

:::note
**Outside reading needed today: one short step on github.com.** Step 7 has you add an SSH key and create a repository in GitHub's website. Everything else is on this page.
:::

### Learn (15 min)

#### What git is
Git is a save-game system for a folder. Each time you "commit", git takes a snapshot of every file and writes a note saying what changed. You can look back at any snapshot, compare two of them, or go back to one if you break something. Because every snapshot remembers which snapshot came before it, history is a chain:

```text A chain of commits
first commit ← second commit ← third commit ← (you are here)
```

Why this course starts with git: by the end you will be able to destroy your whole cluster and rebuild it from this one folder. Anything that is only in your head or only on the cluster is lost. Anything in git comes back.

#### What a repo is, and what "remote" means
A **repo** (repository) is just a folder that git is watching. Your copy on the server is the **local** repo. GitHub holds another copy, called the **remote**, usually named `origin`. `git push` sends your new commits there, so the work survives if the server dies.

#### Why a `.gitignore` before the first commit
Some files must never go into git: kubeconfigs (they contain the keys to your cluster), private keys, and real Secrets. Git remembers everything forever, so a password committed once is in the history even after you delete the file. A `.gitignore` is a list of file name patterns that git will refuse to add. It only helps for files git has never saved, which is why you write it first.

#### A second guard: gitleaks
Ignore rules only work if the file name matches a pattern you thought of. **gitleaks** is a scanner that reads the *contents* of what you are about to commit and looks for things that look like credentials. You will run it as a **pre-commit hook**: a small check that git runs automatically just before each commit and that can say "no, stop".

Two guards, two different ways to fail: the ignore list catches by *name*, gitleaks catches by *content*. You will break each on purpose in step 8.

#### The folders
Git does not save empty folders, so each starts with an empty file called `.gitkeep`. The layout:

| Folder | What goes there |
|---|---|
| `apps/` | Things you keep running, one folder per app |
| `clusters/` | Settings for each cluster (`lab-k3s` now, more later) |
| `phase-01-foundations/` | The exercises from this course, week by week |
| `drills/` | Timed exam practice and break/fix puzzles |
| `infra/` | Scripts and config for the machines themselves |
| `notes/` | Your own write-up, one file per week, plus `mistakes.md` |

### Do
1. **Install git and the pre-commit tool, and tell git who you are.** The name and email are stamped on every commit you make. They do not need to be real, but use the same email as your GitHub account if you want GitHub to link commits to you.
   ```bash
   sudo dnf install -y git python3-pip
   pip install --user pre-commit
   git config --global user.name "Your Name"
   git config --global user.email "you@example.com"
   git config --global init.defaultBranch main
   ```
   Check it worked:
   ```bash
   pre-commit --version
   ```
   It should print a version number. If it says "command not found", your `~/.local/bin` folder is not on your `PATH`. Add it and try again:
   ```bash
   echo 'export PATH=$HOME/.local/bin:$PATH' >> ~/.bashrc && source ~/.bashrc
   ```
   If `pip` instead complains about an "externally-managed-environment", install it in its own virtual environment, then add `~/.venvs/tools/bin` to your `PATH` the same way:
   ```bash
   python3 -m venv ~/.venvs/tools && ~/.venvs/tools/bin/pip install pre-commit
   ```

2. **Create the repo and folders:**
   ```bash
   mkdir ~/k8s-lab && cd ~/k8s-lab && git init
   mkdir -p notes clusters/lab-k3s clusters/lab-kubeadm apps infra drills/breakfix drills/solutions \
     phase-01-foundations/week-01 phase-01-foundations/week-02
   find . -type d -empty -not -path './.git*' -exec touch {}/.gitkeep \;
   ```
   You should see `Initialized empty Git repository in /home/you/k8s-lab/.git/`. The `find` line drops a `.gitkeep` file into every empty folder so git will track them.

3. **Write `.gitignore` before anything else.** Each line is a pattern for names git will refuse to add:
   ```bash
   cat > .gitignore <<'EOF'
   # credentials never enter history
   kubeconfig*
   *.kubeconfig
   k3s.yaml
   *.key
   *.pem
   *.crt
   .env
   secrets/
   *-secret.yaml
   !*-sealed-secret.yaml
   # terraform state can hold secrets too
   *.tfstate
   *.tfstate.*
   EOF
   ```
   What the odd ones mean: `*` matches anything, so `*.key` ignores any file ending in `.key`. `!*-sealed-secret.yaml` is an exception: a "sealed" (encrypted) secret *is* safe to commit, which you will meet in phase 7. One side effect to remember for later: because `*.crt` and `*.pem` are ignored, a certificate you really do want in git needs `git add -f`.

4. **Add gitleaks as a pre-commit hook.** The config file below tells pre-commit which tool to run and which version.
   ```bash
   cat > .pre-commit-config.yaml <<'EOF'
   repos:
     - repo: https://github.com/gitleaks/gitleaks
       rev: v8.30.1   # or the latest release tag on the gitleaks GitHub page
       hooks:
         - id: gitleaks
   EOF
   git add .pre-commit-config.yaml
   pre-commit install
   GOFIPS140=off pre-commit install-hooks
   pre-commit run --all-files
   ```
   `pre-commit install` should print `pre-commit installed at .git/hooks/pre-commit`. `install-hooks` downloads and builds gitleaks, which can take a minute or two. `GOFIPS140=off` turns off Go's FIPS crypto module for that one build, because it can make the build fail with `directory ... fips140 ... outside main module`. The result is cached, so you only repeat that line if you change `rev` or run `pre-commit clean`. You should end up with a line that finishes in `Passed`. If it complains that Go is missing, install it, then repeat the last two commands above:
   ```bash
   sudo dnf install -y golang
   ```
   If it says the `rev` does not exist, open the gitleaks releases page on GitHub, copy the newest version tag, and put it in the config instead.

5. **Write three small files.** `README.md`: what the repo is, and one line saying "rebuild: clone, then `kubectl apply -k`". `notes/week-01.md`: a heading and one sentence on what you hope to learn. `notes/mistakes.md`: a heading, nothing else yet. Use any editor, for example `nano README.md`.

6. **Make the first commit.** First look at what git is about to save, because this is your last chance to catch a mistake:
   ```bash
   git add -A
   git status
   git commit -m "feat: repo skeleton"
   git log --oneline
   ```
   `git status` should list `new file:` lines for `.gitignore`, the `.gitkeep` files, your notes and README. Nothing that looks like a secret. The commit will pause for a second while gitleaks runs, and show `Passed`. `git log --oneline` should show one line: a short code such as `74c5cdf` and your message. That code is the commit's ID.

7. **Put a copy on GitHub.** This is the step that needs the website.
   1. Make an SSH key, so GitHub knows it is really you without a password. Press Enter to accept the defaults (a passphrase is optional but a good idea):
      ```bash
      ssh-keygen -t ed25519 -C "you@example.com"
      cat ~/.ssh/id_ed25519.pub
      ```
      The `cat` prints one long line starting `ssh-ed25519`. That is your **public** key, and it is safe to share. The file without `.pub` is your **private** key. Never share it and never commit it.
   2. In your browser, sign in to GitHub. Go to **Settings, then SSH and GPG keys, then New SSH key**. Paste the line you copied and save. (GitHub's layout changes now and then. If you cannot find it, search GitHub's docs for "adding a new SSH key to your account".)
   3. Go to **New repository**. Name it `k8s-lab`, choose **Private**, and do **not** tick any "add a README" boxes, because your folder already has one.
   4. Back in the terminal, test the key, then connect and push. Replace `you` with your GitHub username:
      ```bash
      ssh -T git@github.com
      git remote add origin git@github.com:you/k8s-lab.git
      git push -u origin main
      ```
      The first time, `ssh` asks "Are you sure you want to continue connecting?". Type `yes`. You should then see a message like `Hi you! You've successfully authenticated, but GitHub does not provide shell access.` That message is a success. After the push, refresh the repo page on GitHub: your files are there.

8. **Break it on purpose, in two ways.** First, try to add a kubeconfig-style file, which the ignore list should stop. Then create a fake private key and force it past the ignore list, which gitleaks should stop:
   ```bash
   touch kubeconfig-test
   git add kubeconfig-test
   { echo '-----BEGIN OPENSSH PRIVATE KEY-----'; head -c 200 /dev/urandom | base64; \
     echo '-----END OPENSSH PRIVATE KEY-----'; } > fake-key-test.txt
   git add -f fake-key-test.txt
   git commit -m "test: this should be blocked"
   ```
   What you should see: the first `git add` prints `The following paths are ignored by one of your .gitignore files: kubeconfig-test`. The `commit` is refused: gitleaks prints `Failed` and a finding for `fake-key-test.txt` with the rule `private-key`, and no commit is made. (`-f` means "force": it says "add this even though it is ignored". The ignore list can be overruled by you, but gitleaks still reads the contents.)

   Now clean up and confirm the tree is clean:
   ```bash
   git restore --staged fake-key-test.txt
   rm -f kubeconfig-test fake-key-test.txt
   git status
   ```
   `git status` should say `nothing to commit, working tree clean`.

:::details Stuck? What if the commit of the fake key was NOT blocked?
The hook is not installed. Install it again, then undo the bad commit, unstage the file, and delete it:

```bash
pre-commit install
git reset --soft HEAD~1
git restore --staged fake-key-test.txt
rm -f fake-key-test.txt
```

`reset --soft HEAD~1` means "undo the last commit but keep my changes". If gitleaks still does not complain, check that the file has the full BEGIN and END lines with random text between them. Different rules catch different patterns, which is why the hook is a safety net and not permission to be careless.
:::

### Check yourself
Try to answer out loud first.

:::details Why must `.gitignore` exist before the first commit, rather than after you notice a mistake?
Git remembers everything it has saved. Adding a file to `.gitignore` afterwards stops *future* commits, but the old commit still holds the secret and anyone with the repo can read it.
:::

:::details If a kubeconfig was pushed last week and deleted today, is the credential safe? What do you do?
No. It is still in the history. Treat it as leaked: rotate it (for K3s that means regenerating the cluster's certificates or reinstalling), then clean the history or recreate the repo.
:::

:::details Which folder would a timed CKA task go in, and which would a Deployment you keep running go in?
The timed task goes in `drills/`. The Deployment you keep running goes in `apps/` (and today's practice manifests go under `phase-01-foundations/`).
:::

Docs: grec gignore gleaks precommit gbook

## Day 1: Install K3s on Rocky Linux 10
Goal: A working single-node cluster, and a clear picture of what is running inside it.

:::note
**Outside reading needed today: none to follow along.** If the install fails, the first place to look is K3s's own [requirements page](https://docs.k3s.io/installation/requirements) (see the Firewalld and RHEL sections). I have not been able to confirm every detail for Rocky Linux 10, so that page is the source of truth if mine disagrees.
:::

### Learn (20 min)

#### What Kubernetes is
You have run containers with Podman. Imagine you now have 50 containers over 10 computers. Who decides which computer runs which container? Who restarts one that crashes at 3am? Who lets the others find it? **Kubernetes** (often written K8s) is that manager: you describe what you want running, and it does the work of making it so, on whichever computers it has.

#### The words
- A **node** is one computer (or VM) that runs containers.
- A **cluster** is a group of nodes managed together as one.
- The **control plane** is the brain. It decides what should run where. It has four parts:
  - the **API server**: the front desk. Everything, including your commands, goes through it;
  - the **datastore**: the cluster's notebook, where every object and its desired state are saved;
  - the **scheduler**: picks which node runs each new pod;
  - the **controller manager**: runs the loops from Day 3 that keep reality matching what you asked for.
- The **node components** are the hands that do the work on each machine:
  - the **kubelet**: a foreman on each node who takes orders from the control plane and makes sure the right containers are running;
  - the **container runtime** (containerd here, a cousin of what Podman uses): actually starts the containers;
  - **kube-proxy**: sets up the networking rules that let Services work (Day 4).

#### What K3s is
Normal Kubernetes is several programs that you install and join together by hand (you will do that in week 8). **K3s** is Kubernetes squeezed into one program and one service, which makes it quick to install on a single machine. Everything above is still there, just packaged together. Because there is only one machine, it is both the brain and the hands, which is why it will show up later as both "control-plane" and a worker.

K3s uses its own containerd, not Podman. Your Podman setup is separate and untouched.

#### What `kubectl` and a kubeconfig are
`kubectl` ("kube-control", people say "cube-cuttle" or "cube-C-T-L") is the remote control: it sends your commands to the API server. It finds the API server's address and your login in a file called a **kubeconfig**, by default `~/.kube/config`. That file is effectively the keys to the cluster, so it is in your `.gitignore` and you never share it.

### Do
1. **Open the firewall.** Rocky runs a firewall called firewalld. The first rule lets you reach the cluster's front desk (port 6443). The next two tell the firewall to trust traffic from the cluster's own internal networks (the pods' `10.42.0.0/16` and the Services' `10.43.0.0/16`), otherwise pods cannot talk to each other.
   ```bash
   sudo firewall-cmd --permanent --add-port=6443/tcp
   sudo firewall-cmd --permanent --zone=trusted --add-source=10.42.0.0/16
   sudo firewall-cmd --permanent --zone=trusted --add-source=10.43.0.0/16
   sudo firewall-cmd --reload
   ```
   Each command should print `success`. `--permanent` means "survive a reboot", and `--reload` applies it now.

2. **Install K3s.** This downloads and runs the official install script. SELinux (Rocky's extra security layer) can stay on: the installer adds the matching rules for K3s automatically.
   ```bash
   curl -sfL https://get.k3s.io | sudo sh -
   sudo /usr/local/bin/k3s kubectl get nodes
   ```
   Use the full path to `k3s` here. The installer puts it in `/usr/local/bin`, which Rocky's `sudo` does not search, so plain `sudo k3s` says `command not found`.

   The install takes a minute or two and prints a few lines about creating a systemd service. Then you should see:
   ```text Expected output, roughly
   NAME     STATUS   ROLES                  AGE   VERSION
   rocky1   Ready    control-plane,master   30s   v1.3x.x+k3s1
   ```
   `STATUS Ready` means the node is healthy. If it says `NotReady`, wait 30 seconds and run it again. (Your node name will be your computer's hostname.)

3. **Make `kubectl` work without `sudo`.** K3s keeps the kubeconfig in a file only root can read. You copy it to your own folder and make yourself the owner:
   ```bash
   mkdir -p ~/.kube
   sudo cp /etc/rancher/k3s/k3s.yaml ~/.kube/config
   sudo chown $USER ~/.kube/config
   kubectl get nodes
   ```
   The last line should show the same node as before. If it says `permission denied` or asks for a username, the copy or the `chown` did not run.

   Now give the connection a proper name. Inside the kubeconfig, a **context** is a saved pairing of a cluster and a login, and K3s calls its context `default`. Every cluster in this course gets a context named after it, the way each exam task starts with a `kubectl config use-context ...` line, and a second cluster arrives in week 8, so rename it now:
   ```bash
   kubectl config rename-context default lab-k3s
   kubectl config get-contexts
   ```
   You should see `Context "default" renamed to "lab-k3s".` and then:
   ```text Expected output
   CURRENT   NAME      CLUSTER   AUTHINFO   NAMESPACE
   *         lab-k3s   default   default
   ```
   Only the context's name changes; the cluster and user entries inside it keep the name `default`. If you run the rename again, it says `cannot rename the context "default", it's not in ...`. That is fine: the context is already called `lab-k3s`, which `get-contexts` confirms. Copying `k3s.yaml` over `~/.kube/config` again (for example after a reinstall) brings back `default`, so run the rename after every copy.

4. **Add a shortcut and tab-completion.** You will type `kubectl` hundreds of times; `k` is quicker, and pressing Tab will finish names for you:
   ```bash
   sudo dnf install -y bash-completion
   echo 'source <(kubectl completion bash)' >> ~/.bashrc
   echo 'alias k=kubectl' >> ~/.bashrc
   echo 'complete -o default -F __start_kubectl k' >> ~/.bashrc
   source ~/.bashrc
   ```
   Test it: type this and press Tab before Enter. It should complete to `k get nodes`.
   ```bash
   k get no
   ```

5. **Optional: control it from another computer.** Copy `~/.kube/config` to your desktop and change the `server:` line from `127.0.0.1` to this server's IP address. Skip this if you are happy working on the server.

6. **See what is running inside your new cluster:**
   ```bash
   kubectl get pods -A
   ```
   `-A` means "all namespaces". A namespace is a folder inside the cluster (Day 2 explains). You should see pods in a namespace called `kube-system`, roughly:
   ```text Expected output, roughly
   NAMESPACE     NAME                                      READY   STATUS      RESTARTS   AGE
   kube-system   coredns-xxxxxxxxxx-xxxxx                  1/1     Running     0          2m
   kube-system   local-path-provisioner-xxxxxxxxx-xxxxx    1/1     Running     0          2m
   kube-system   metrics-server-xxxxxxxxx-xxxxx            1/1     Running     0          2m
   kube-system   helm-install-traefik-xxxxx                0/1     Completed   0          2m
   kube-system   svclb-traefik-xxxxxxxx-xxxxx              2/2     Running     0          1m
   kube-system   traefik-xxxxxxxxx-xxxxx                   1/1     Running     0          1m
   ```
   What each one is, in a sentence:
   - **coredns**: the cluster's phone book. It turns names such as `web` into IP addresses (Day 4).
   - **local-path-provisioner**: creates folders on the node's disk when an app asks for storage (Day 6).
   - **metrics-server**: measures CPU and memory use, so `kubectl top` works (Day 5).
   - **traefik**: the receptionist that routes web requests from outside to the right app (Day 4). `svclb-traefik` is the little helper that opens ports 80 and 443 on the node for it.
   - **helm-install-traefik** `Completed` is a one-time job that installed Traefik. `Completed` is fine and expected; it is not an error.

   It can take a couple of minutes for everything to show `Running`. If a pod stays unhealthy after five minutes, describe it (use its real name) and read the bottom:
   ```bash
   kubectl describe pod <name> -n kube-system
   ```

7. **Break it on purpose: stop the whole cluster.**
   ```bash
   sudo systemctl stop k3s
   kubectl get nodes
   ```
   You should see an error like `The connection to the server 127.0.0.1:6443 was refused`. With the service stopped, nothing is answering at the front desk, so `kubectl` has nobody to talk to. Now read the service's own log to see it shutting down:
   ```bash
   sudo journalctl -u k3s -n 50
   ```
   Then start it again and time how long until `kubectl get nodes` works:
   ```bash
   sudo systemctl start k3s
   kubectl get nodes
   ```
   It usually takes 10 to 30 seconds. Remember these two, because you will come back to them whenever the cluster misbehaves. The first tells you whether the service is running, and the second shows its logs:
   ```bash
   systemctl status k3s
   sudo journalctl -u k3s
   ```

8. **Commit.** Write down what you did in `clusters/lab-k3s/install.md`: the commands from steps 1 to 4 and one line on what each does, in your own words. Do **not** put the kubeconfig or the node token in it. Add a few lines to `notes/week-01.md`, then:
   ```bash
   cd ~/k8s-lab
   git add clusters/lab-k3s notes
   git status
   git commit -m "feat(week-01): k3s install notes for lab-k3s"
   git push
   ```
   `git status` should list only those files.

### Check yourself
:::details Why does `kubectl get nodes` show your node as both control plane and worker?
K3s has one machine, so that one machine runs the brain (API server, scheduler, controllers, datastore) and also the hands (kubelet, containerd). Normal clusters split these over different machines.
:::

:::details What does `systemctl status k3s` show, and where are the logs?
Whether the K3s service is running, plus the last few log lines. The full logs are in the system journal:

```bash
sudo journalctl -u k3s
```
:::

:::details Name the parts of the control plane, and the parts of a node.
Control plane: API server, datastore, scheduler, controller manager. Node: kubelet, container runtime (containerd), kube-proxy.
:::

Docs: k3sq k3sreq comp compl k9s labdoc

## Day 2: Pods and kubectl fundamentals
Goal: Run a pod, inspect it, break it, and read the error. This is the debugging loop you will use for the rest of your Kubernetes life.

:::note
**Outside reading needed today: none.** Everything is on this page.
:::

### Learn (20 min)

#### Container, image, pod
You know these from Podman, so briefly:
- An **image** is the frozen recipe: an app plus everything it needs, packed into a file. `nginx` is an image.
- A **container** is a running copy of an image.
- A **Pod** is Kubernetes' smallest unit: a little room that holds one container (sometimes two or three that must work as a team). Everything in the room shares one network address and can share storage. Kubernetes never runs a bare container; it always runs a pod. If you have used `podman pod`, the idea is the same.

Almost every pod has exactly one container, so "the pod" and "the app" mean the same thing for now.

#### How you talk to Kubernetes
Every `kubectl` command is a request to the API server (the front desk from Day 1). Four verbs cover most of what you will do:

| Command | Plain meaning |
|---|---|
| `kubectl get` | List things: a short table |
| `kubectl describe` | Show one thing in detail, including its **Events** (a diary of what happened to it) |
| `kubectl logs` | Show what the app inside printed |
| `kubectl exec` | Run a command inside the container, like a remote shell |

`describe` and its Events section are the most useful debugging tool you have. Whenever something is stuck, start there.

#### YAML: how you describe a thing
You can create a pod with one command, but real work is done with **manifests**: text files in YAML that describe what you want. You send the file to the API server with `kubectl apply -f file.yaml`. YAML is nested lists and key: value pairs, where indentation (spaces only, never tabs) shows what belongs to what.

Nobody types a manifest from a blank page. You ask `kubectl` to write a draft: `kubectl run ... --dry-run=client -o yaml` means "work out what you *would* create, but do not create it, and print it as YAML". Then you save, edit and apply that file.

#### Labels and namespaces
- A **label** is a sticky note on an object, such as `app: web`. You can filter by it: `kubectl get pods -l app=web`. Day 3 shows why labels matter so much.
- A **namespace** is a folder inside the cluster. Names only need to be unique within one, and you can delete a whole folder at once. K3s's own pods live in `kube-system`; anything you create without saying otherwise goes into `default`. Pass `-n lab` to work in a namespace called `lab`.

#### `create` versus `apply`
`kubectl create -f file.yaml` says "make this new thing" and fails if it already exists. `kubectl apply -f file.yaml` says "make the cluster match this file", creating it if it is missing and updating it if it is not. You will nearly always use `apply`.

### Do
1. **Run a pod the quick way, then look at it from four angles:**
   ```bash
   kubectl run web --image=docker.io/library/nginx:stable
   kubectl get pods -o wide
   ```
   You should see `pod/web created`, then a table. The STATUS starts at `ContainerCreating` (the image is downloading) and becomes `Running` after a few seconds. Run `get pods` again until it does. `-o wide` adds the pod's IP address and which node it runs on.
   ```bash
   kubectl describe pod web
   ```
   A long page. The parts to know: **Status** and **IP** near the top; **Containers** (which image, whether it is running); **Conditions**; and at the very bottom **Events**, a diary such as `Scheduled`, `Pulling`, `Pulled`, `Created`, `Started`. If a pod is ever stuck, the reason is usually in Events.

   Next, make nginx write something to its log, then read it. Take the pod's IP from `-o wide` and request a page from it, then read the logs:
   ```bash
   curl http://10.42.0.15      # use YOUR pod's IP
   kubectl logs web
   ```
   You should see the nginx welcome page's HTML, and then a log line showing your request (`"GET / HTTP/1.1" 200`). Finally, step inside the container:
   ```bash
   kubectl exec -it web -- sh
   ```
   `-it` connects your keyboard to the container, and `--` separates kubectl's own options from the command to run (`sh`). You get a prompt inside the pod. Look around, then leave with `exit` (or Ctrl+D):
   ```bash
   ls
   cat /etc/os-release
   exit
   ```

2. **Generate a YAML draft, save it in the repo, and apply it.**
   ```bash
   mkdir -p ~/k8s-lab/phase-01-foundations/week-01/pods && cd ~/k8s-lab
   kubectl run web2 --image=docker.io/library/nginx:stable --dry-run=client -o yaml > phase-01-foundations/week-01/pods/web2.yaml
   cat phase-01-foundations/week-01/pods/web2.yaml
   ```
   Nothing was created yet. The `cat` shows what kubectl drafted:
   ```yaml What kubectl wrote
   apiVersion: v1
   kind: Pod
   metadata:
     creationTimestamp: null
     labels:
       run: web2
     name: web2
   spec:
     containers:
     - image: docker.io/library/nginx:stable
       name: web2
       resources: {}
     dnsPolicy: ClusterFirst
     restartPolicy: Always
   status: {}
   ```
   Reading it: `kind: Pod` says what this is; `metadata` holds the name and labels (note `kubectl run` automatically added the label `run: web2`); `spec` is what you want: one container with this image. `creationTimestamp: null` and `status: {}` are leftovers you can ignore. Now create the pod from the file:
   ```bash
   kubectl apply -f phase-01-foundations/week-01/pods/web2.yaml
   ```
   You should see `pod/web2 created`. Run the same command again: this time it says `pod/web2 unchanged`, because the file already matches the cluster. That is `apply` doing its job. Now try `create` on the same file:
   ```bash
   kubectl create -f phase-01-foundations/week-01/pods/web2.yaml
   ```
   You should get an error ending `pods "web2" already exists`. That is the difference between the two commands.

3. **The Podman bridge.** Kubernetes can read YAML that Podman writes. (If `podman` is not installed, run `sudo dnf install -y podman` first.) Start a container with Podman, ask Podman to describe it as Kubernetes YAML, and look at what you get:
   ```bash
   podman run -d --name pm-nginx docker.io/library/nginx:stable
   podman kube generate pm-nginx > phase-01-foundations/week-01/pods/from-podman.yaml
   cat phase-01-foundations/week-01/pods/from-podman.yaml
   ```
   You will see a Pod manifest, probably with extra annotations and fields that Kubernetes does not need. Open it in your editor and cut it down to the essentials: `apiVersion`, `kind`, `metadata.name`, and one container with a name and an image, like the `web2.yaml` above. Then apply it, check it, and remove the Podman container. You can also try the reverse later with `podman kube play`.
   ```bash
   kubectl apply -f phase-01-foundations/week-01/pods/from-podman.yaml
   kubectl get pods
   podman rm -f pm-nginx
   ```

4. **Read the built-in manual.** `kubectl explain` documents every field without leaving the terminal:
   ```bash
   kubectl explain pod.spec.containers
   kubectl explain pod.spec.containers.image
   ```
   You should see a description of each field. Use this any time you forget what a field is called or does.

5. **Labels.** List labels, add one, and filter by it:
   ```bash
   kubectl get pods --show-labels
   kubectl label pod web app=web
   kubectl get pods -l app=web
   ```
   You should see `web` have both `run=web` and `app=web` labels, and the filtered list should show only `web`.

6. **Namespaces.** Create one and run a pod inside it:
   ```bash
   kubectl create namespace lab
   kubectl run web --image=docker.io/library/nginx:stable -n lab
   kubectl get pods
   kubectl get pods -n lab
   kubectl get pods -A
   ```
   Notice you now have two pods both called `web`: one in `default`, one in `lab`. `kubectl get pods` shows only `default`, `-n lab` shows only `lab`, and `-A` shows both.

7. **Break it on purpose: two ways.**
   First, a bad image name:
   ```bash
   kubectl run bad --image=docker.io/library/nginx:no-such-tag
   kubectl get pods
   ```
   After a few seconds the status becomes `ErrImagePull`, then `ImagePullBackOff` ("I tried to download it, it failed, and I am waiting before I try again, for longer each time"). Find out why:
   ```bash
   kubectl describe pod bad
   ```
   At the bottom, in Events, you should see lines like `Failed to pull image ... not found`. Write the status word and the event line in `notes/mistakes.md`.

   Second, take away a label and see what can still find the pod:
   ```bash
   kubectl label pod web app-
   kubectl get pods -l app=web
   ```
   The trailing dash means "remove this label". The filtered list is now empty (`No resources found`), because the sticky note is gone. Remember this: it is exactly how a Service will lose its pods on Day 4.

   Finally, see what a bare pod's weakness is:
   ```bash
   kubectl delete pod web
   kubectl get pods
   ```
   It is gone, and nothing brings it back. Day 3's Deployment is the fix.

8. **Clean up and commit.** Remove everything you created so tomorrow starts clean, and keep only working YAML in the repo:
   ```bash
   kubectl delete pod web2 bad --ignore-not-found
   kubectl delete pod pm-nginx pm-nginx-pod --ignore-not-found
   kubectl delete namespace lab
   kubectl get pods -A
   ```
   (The Podman-generated pod has whatever name Podman gave it. If it is still there, `kubectl get pods` shows its name; delete it with `kubectl delete pod <name>`.) `get pods -A` should show only the `kube-system` pods from Day 1. Then:
   ```bash
   git add phase-01-foundations/week-01/ notes && git commit -m "feat(week-01): first pods from generated yaml" && git push
   ```

:::note
A tip for step 3: images you build in Podman are not visible to K3s, which has its own containerd image store. Pull from a registry, or export from Podman and import into K3s:

```bash
podman save -o myimage.tar localhost/myimage:latest
sudo k3s ctr images import myimage.tar
```
:::

### Check yourself
:::details What is the difference between `kubectl create` and `kubectl apply`?
`create` only makes new things and fails if the thing exists. `apply` makes the cluster match your file, creating or updating as needed. You saw `already exists` from `create` in step 2.
:::

:::details What happens to a bare pod when you delete it?
It is gone for good. Nothing owns it, so nothing recreates it.
:::

:::details Where do you look first when a pod will not start?
Describe it, and read the Events section at the bottom:

```bash
kubectl describe pod <name>
```
:::

Docs: pods labels ns qref dbgpod podgen

## Day 3: Deployments and rolling updates
Goal: Understand that you tell Kubernetes what you want, not how to do it, and that it keeps reality matching your wish. Almost everything else in Kubernetes is built on that one idea.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The links at the bottom are extra, for later, and nothing here depends on them.
:::

### Learn (25 min)

#### The problem: pods are mortal
On Day 2 you ran a bare pod and deleted it. It was gone, and nothing brought it back. That is fine for an experiment, but it is no good for a website. Real machines crash, get rebooted and run out of memory, and when that happens a real app needs a new copy to appear without you noticing.

So you need something that watches your pods and replaces the dead ones. That something is built from two objects, one on top of the other.

#### The pizza shop
Picture a pizza shop.
- A **Pod** is one cook. Cooks get sick, go home, or burn the kitchen down. Any cook can be replaced by an identical one.
- A **ReplicaSet** is the shift supervisor. Their only job: "I must have exactly 3 cooks on shift." They count the cooks every few seconds. Two cooks? Hire one. Four? Send one home. They don't care *which* cook, only the number.
- A **Deployment** is the manager with the order sheet. The sheet says "3 cooks, using recipe v1". When you want to change the recipe, the manager doesn't close the shop. They hire a *new* supervisor for recipe v2, move cooks across one at a time, then retire the old supervisor. The shop never goes dark.

You only ever talk to the manager (the Deployment). You change the order sheet, and the layers below sort themselves out.

```text The chain
Deployment "web"            you create this: the order sheet
  └─ ReplicaSet web-7c5d…   the Deployment creates this: counts pods
       ├─ Pod web-7c5d…-x2k8p     the ReplicaSet creates these
       ├─ Pod web-7c5d…-m9q4t
       └─ Pod web-7c5d…-b6w1z
```

Where the pizza shop breaks down: real cooks don't get replaced by identical clones in two seconds. Pods do, and that is the whole point.

#### Declarative: say where you want to end up
There are two ways to give directions.
- **Imperative** is turn-by-turn: "start a pod. Now start another. Now delete that one." You do the steps.
- **Declarative** is a destination: "I want 3 pods running nginx." Kubernetes works out the steps.

A Deployment is declarative. You don't say "start three pods". You say "there should be three" and write that in a file. After that, Kubernetes owns the problem.

#### How it keeps its promise: the loop
Inside Kubernetes are small programs called **controllers**. Each one runs this loop forever:

1. Look at what you asked for (the *desired state*: "3 pods").
2. Look at what actually exists (the *actual state*: "2 pods, one just died").
3. If they differ, do the smallest thing that closes the gap (create 1 pod).
4. Go back to step 1.

That is the supervisor counting cooks. It isn't a one-off script that fires when something breaks. It is a loop that never stops, so it also fixes things nobody told it about. You will see this loop fix things in the next hour.

#### Labels and selectors: how the supervisor knows which cooks are theirs
A **label** is a sticky note on an object, such as `app: web`. You choose the words. A **selector** is a question: "everyone wearing the sticky note `app: web`".

The ReplicaSet's counting rule is "count the pods that match my selector". When it needs to create a pod it uses a *template*, which is a blueprint for new pods that includes the sticky notes new pods will wear. So the same label appears in two places in your file:
- `selector.matchLabels`: who I count.
- `template.metadata.labels`: what sticky note new pods get.

They must match. If they didn't, the supervisor would hire a cook, fail to see them (wrong sticky note), conclude "I still have zero cooks" and hire again, forever. Kubernetes refuses a file where they disagree, and you will see that error later today.

#### Reading the file, line by line
This is the Deployment you will type in a moment. Read every comment now.

```yaml deployment.yaml, annotated
apiVersion: apps/v1        # which part of the Kubernetes API this object belongs to
kind: Deployment           # what sort of object: the manager with the order sheet
metadata:
  name: web                # this object's name; must be unique among Deployments
spec:                      # "spec" = the specification = what you WANT
  replicas: 3              # how many pods: the "3 cooks"
  selector:
    matchLabels:
      app: web             # "count pods wearing the sticky note app=web"
  template:                # the blueprint used whenever a new pod is needed
    metadata:
      labels:
        app: web           # new pods get this sticky note (must match the selector)
    spec:                  # this inner spec describes the POD
      containers:
        - name: nginx      # a name for the container inside the pod
          image: docker.io/library/nginx:stable   # which container image to run
          ports:
            - containerPort: 80    # documentation: nginx listens on port 80
```

Two things to notice. First, a Deployment's `spec` has a pod's whole `spec` nested inside `template`. A Deployment is "a pod blueprint plus a number". Second, YAML cares about spaces: indent with spaces, never tabs, and children are indented under parents.

#### Rolling updates: changing the recipe without closing the shop
Suppose you change the image from `nginx:stable` to `nginx:1.27`. The Deployment does not kill all three pods and start three new ones, because the site would be down in between. Instead:

1. It creates a **new ReplicaSet** for the new recipe, starting at 0 pods.
2. It adds one new pod.
3. Only when that new pod is *Ready* does it remove one old pod.
4. Repeat until all 3 are new. The old ReplicaSet is kept at 0 pods, not deleted.

By default it may run up to 25% extra pods during the swap and may not take away any old pod until a new one is ready (for 3 replicas this means: at most 1 extra, and never fewer than 3 serving). That is why a *bad* update is harmless. If the new pod can never become Ready, the old pods are never removed, and your site keeps serving. Step 6 below makes you watch this happen.

The old ReplicaSet being kept is also what makes **rollback** instant: "undo" just means "scale the old supervisor back up and the new one down".

#### Words you just met

| Word | Plain meaning |
|---|---|
| Pod | One running copy of your app (one cook) |
| ReplicaSet | Keeps exactly N matching pods alive (the supervisor) |
| Deployment | Owns ReplicaSets so you can update and roll back (the manager) |
| Controller | A loop that compares what you asked for with what exists, and fixes the difference |
| Label | A key=value sticky note on an object |
| Selector | A question that finds objects by their labels |
| Rollout | One update of a Deployment from an old pod blueprint to a new one |
| Revision | A numbered snapshot of the blueprint, used for rollback |

### Do
Each step says what to type, what you should see, and what it means. Your pod names will have different random letters from the ones shown here. That is normal.

You will want **two terminals** open on the server for a few steps. Call them Terminal A and Terminal B.

1. **Clear out Day 2.** A ReplicaSet counts *any* pod with its sticky note, including leftover bare pods you made yesterday, and would adopt them. Make sure they are gone so the numbers today make sense:
   ```bash
   kubectl delete pod web web2 --ignore-not-found
   kubectl get pods
   ```
   You should see `No resources found in default namespace.` If you cleaned up at the end of Day 2, the `delete` finds nothing, and that is fine.

2. **Type the Deployment from the annotated version above.** Do not paste it. The typing is what teaches you where the indentation goes. Save it as `~/k8s-lab/phase-01-foundations/week-01/web/deployment.yaml` (create the folder first with `mkdir -p`), leave out the comments if you like, then apply it:
   ```bash
   cd ~/k8s-lab
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   ```
   You should see `deployment.apps/web created`. If you see an error about `mapping values` or `did not find expected key`, your indentation is off: compare your spaces to the annotated version line by line.

3. **Look at the whole chain:**
   ```bash
   kubectl get deploy,rs,pods
   ```
   You should see something like this (wait a few seconds if a pod says `ContainerCreating`):
   ```text Expected output, roughly
   NAME                  READY   UP-TO-DATE   AVAILABLE   AGE
   deployment.apps/web   3/3     3            3           20s

   NAME                            DESIRED   CURRENT   READY   AGE
   replicaset.apps/web-7c5ddbdf54  3         3         3       20s

   NAME                      READY   STATUS    RESTARTS   AGE
   pod/web-7c5ddbdf54-b6w1z  1/1     Running   0          20s
   pod/web-7c5ddbdf54-m9q4t  1/1     Running   0          20s
   pod/web-7c5ddbdf54-x2k8p  1/1     Running   0          20s
   ```
   How to read it: the Deployment is `web`. It created ReplicaSet `web-7c5ddbdf54`, which is the Deployment's name plus a fingerprint of the pod blueprint. That ReplicaSet created three pods, named *ReplicaSet name + random letters*. So you can read any pod's name backwards to find its owner. `3/3` means 3 ready out of 3 wanted.

4. **Kill a pod and watch the loop.** In Terminal A start a live view (stop it later with `Ctrl+C`):
   ```bash
   kubectl get pods -w
   ```
   In Terminal B, delete one pod (use one of *your* pod names):
   ```bash
   kubectl delete pod web-7c5ddbdf54-x2k8p
   ```
   In Terminal A you should see the old pod go `Terminating` and a brand-new pod with a different name appear, go `ContainerCreating`, then `Running`, within a few seconds.

   This is the controller loop. Desired state was 3; actual state dropped to 2; the ReplicaSet created one pod to close the gap. Nobody told it to. Stop the watch with `Ctrl+C`.

5. **Change the count two ways, and see them fight.**
   First the quick way, directly on the live cluster:
   ```bash
   kubectl scale deploy/web --replicas=5
   kubectl get pods
   ```
   You should see 5 pods. Now apply your file again, which still says `replicas: 3`:
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   kubectl get pods
   ```
   Two pods go `Terminating` and you are back to 3. `kubectl scale` changed only the live cluster, not your file, so the file overruled it the next time you applied it.

   The lesson, which this whole course is built on: **the file in git is the truth; the cluster is just where it is currently running.** If you want a change to last, change the file and apply it. Quick `kubectl` edits are fine for experiments, but they are lost the next time the file is applied.

6. **Roll out a new version.** Keep Terminal A running `kubectl get pods -w`, then in Terminal B:
   ```bash
   kubectl set image deploy/web nginx=docker.io/library/nginx:1.27
   kubectl rollout status deploy/web
   ```
   Read the command: *in Deployment web, set the container named `nginx` to this image.* The part before `=` is the container `name:` from your file, not the word "image". In Terminal A you should see a new pod appear, then an old one terminate, repeating until all three are new. `rollout status` ends with `deployment "web" successfully rolled out`.

   Then look at the ReplicaSets:
   ```bash
   kubectl get rs
   ```
   You should see two: a new one with 3 pods, and the old one with `DESIRED 0`. The old supervisor is sitting idle, kept so you can roll back.

   Notice what just happened: the cluster now runs `1.27` but your file still says `stable`. The cluster has **drifted** from the file. Step 10 fixes that.

7. **Break it: roll out a bad version.** This is the experiment that shows why rolling updates are safe.
   ```bash
   kubectl set image deploy/web nginx=docker.io/library/nginx:no-such-tag
   kubectl get pods
   ```
   After a few seconds you should see **four** pods: three old ones `Running` and one new one in `ErrImagePull`, then `ImagePullBackOff`:
   ```text Expected output, roughly
   NAME                   READY   STATUS             RESTARTS   AGE
   web-5d8b7c6f9-4kz2p    0/1     ImagePullBackOff   0          25s
   web-7c5ddbdf54-b6w1z   1/1     Running            0          6m
   web-7c5ddbdf54-m9q4t   1/1     Running            0          6m
   web-7c5ddbdf54-q7r3d   1/1     Running            0          6m
   ```
   Find out why the new pod is stuck. Use the name of *your* broken pod:
   ```bash
   kubectl describe pod web-5d8b7c6f9-4kz2p
   ```
   Scroll to the **Events** section at the bottom. You should see lines like `Failed to pull image ... not found` and `Back-off pulling image`. The tag does not exist, so the image cannot be downloaded. Events are where Kubernetes tells you what went wrong, and you will read them every time something breaks.

   Why did your site stay up? Kubernetes had one new pod that never became Ready, so by the rule in "Rolling updates" above it was not allowed to remove any old pod. Three healthy pods were serving the whole time.

   Now recover:
   ```bash
   kubectl rollout undo deploy/web
   kubectl get pods
   ```
   You should see `deployment.apps/web rolled back`, and the broken pod disappears.

8. **Read the history.**
   ```bash
   kubectl rollout history deploy/web
   ```
   You should see a table of revisions, something like `1`, `3`, `4`. The `CHANGE-CAUSE` column probably says `<none>`; that is fine, it only fills in if you annotate the change yourself. Why does it skip 2? Each rollout or rollback gets the next number, and when you roll back to an old blueprint it is renumbered as the newest (here 4), replacing its old entry. You are now running the `1.27` blueprint again, because that was the last good one before the bad tag.

9. **Break it once more: a selector that doesn't match.** Edit `deployment.yaml` and change *only* the label under `template.metadata.labels` from `app: web` to `app: webb`. Apply it:
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   ```
   You should get an error similar to ``The Deployment "web" is invalid: spec.template.metadata.labels: Invalid value ... `selector` does not match template `labels` ``. This is the "supervisor can't see the cooks they hire" problem from earlier, caught before anything runs. Change `webb` back to `web`.

10. **Commit: make the file tell the truth.** Right now the cluster runs `1.27` with 3 replicas, but you want the repo to say `replicas: 2` and the plain `stable` image. Edit the file so it says exactly that, and add two lines to `notes/mistakes.md`: anything that surprised you, and whether you were tempted to use `kubectl scale` instead of editing the file. Then apply, check and commit:
    ```bash
    cd ~/k8s-lab
    kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
    kubectl get deploy web
    git add phase-01-foundations/week-01/web notes
    git commit -m "feat(week-01): web deployment with rolling update"
    git push
    ```
    `kubectl get deploy web` should show `2/2`.

### Check yourself
Try to answer each one out loud before opening the answer.

:::details Why do the old pods keep running when a rollout fails?
A Deployment is not allowed to remove an old pod until a new pod is Ready. A pod that can't pull its image never becomes Ready, so the swap never advances and the old pods are never removed.
:::

:::details What would happen if the selector didn't match the pod template's labels?
Kubernetes rejects the file with an error, because a ReplicaSet created from it could never count its own pods and would keep creating new ones. You saw this in step 9.
:::

:::details I ran `kubectl scale` and then re-applied my file, and the count went back. Why?
`scale` changed only the live cluster. `apply` makes the cluster match the file, so the file's number won. Edit the file if you want the change to stay.
:::

:::details Can you say the controller loop in four steps, with no notes?
Look at desired state. Look at actual state. If they differ, do the smallest thing to close the gap. Repeat forever.
:::

### Extra reading (optional, not needed to finish today)
- The official page on [Deployments](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/) is a good reference *after* today. It is long and dense, so don't start there.
- The optional [Performing a Rolling Update](https://kubernetes.io/docs/tutorials/kubernetes-basics/update/update-intro/) tutorial runs on Kubernetes' own browser-based sandbox, so you can see the same idea with no cluster of your own.

Docs: deploy rs objs labels rollout

## Day 4: Services and Ingress
Goal: Reach your app from inside the cluster by name, and from your network through a hostname.

:::note
**Outside reading needed today: none.** Everything is on this page. Step 5 has you edit a file on your desktop (`/etc/hosts`); the page explains how.
:::

### Learn (25 min)

#### The problem: pods keep changing address
On Day 3 you deleted a pod and a replacement appeared, with a new name and a new IP address. If another app had been talking to the old IP, it would now be talking to nothing. Pod addresses are not something to rely on.

#### Service: a permanent front desk
A **Service** is a permanent address and name that sits in front of a group of pods. Think of the front desk at a company: the phone number never changes, even though the staff behind it come and go. You call the number; the desk passes you to whoever is free.

How does the Service know which pods are "its staff"? The same way a ReplicaSet does: a **selector** that matches the pods' labels. The Service says "send traffic to every pod wearing the sticky note `app: web`". The live list of matching pods and their addresses is called the Service's **endpoints**, and Kubernetes keeps it up to date as pods come and go. If the selector matches nothing, the list is empty and the Service has nobody to send traffic to.

A Service has:
- a **name**, `web`, which cluster DNS (the phone book from Day 1) turns into an IP address. From another pod in the same namespace you just use `http://web`. The full name is `web.default.svc.cluster.local`: `web` is the Service, `default` is the namespace.
- a **port**: the number the front desk answers on.
- a **targetPort**: the port the *pod* is listening on. They can differ. Here both are 80.

#### Service types: who can call the front desk
| Type | Who can reach it |
|---|---|
| `ClusterIP` (the default) | Only things inside the cluster |
| `NodePort` | Also from outside, on a high port (30000 to 32767) on the node's own IP |
| `LoadBalancer` | Also from outside, on a normal port; K3s has a built-in helper for this (you will use it in later weeks) |

#### Ingress: a receptionist who reads the address
Opening a different port for every app gets silly. What you want is one door, port 80, with a receptionist who looks at which *website name* you asked for and sends you to the right Service: `web.lab.test` goes to the web Service, `web2.lab.test` goes to another.

That is **Ingress**, but note there are two pieces:
- An **Ingress** object is just the rules: "host `web.lab.test`, path `/`, send to Service `web`". It does nothing on its own.
- An **ingress controller** is the program that reads those rules and acts on them. K3s comes with one called **Traefik**, which you saw running on Day 1.

#### The whole journey of one request
```text Browser to pod
you type http://web.lab.test
  1. /etc/hosts (or DNS) turns web.lab.test into your server's IP address
  2. the request arrives at the server, port 80  → Traefik is listening there
  3. Traefik reads the Ingress rules: host web.lab.test → Service "web"
  4. the Service picks one of its endpoints (a healthy matching pod)
  5. the pod's nginx answers, and the reply goes back the same way
```
Memorise this chain. When something is broken, the skill is finding *which step* failed, and the symptom tells you: no answer at all is steps 1 or 2; "404 page not found" from Traefik means step 3 found no matching rule; "503 service unavailable" means the Service has no endpoints (step 4); and the nginx page means all of it worked.

### Do
Make sure your Day 3 Deployment `web` is still running with 2 replicas:

```bash
kubectl get deploy web
```

If not, apply it again from `phase-01-foundations/week-01/web/deployment.yaml`.

1. **Write a Service.** Type this into `phase-01-foundations/week-01/web/service.yaml` and apply it:
   ```yaml service.yaml
   apiVersion: v1
   kind: Service
   metadata:
     name: web
   spec:
     selector:
       app: web          # send traffic to pods with this label
     ports:
       - port: 80        # the front desk answers on 80
         targetPort: 80  # and passes it to port 80 in the pod
   ```
   ```bash
   cd ~/k8s-lab
   kubectl apply -f phase-01-foundations/week-01/web/service.yaml
   kubectl get svc web
   kubectl get endpoints web
   ```
   You should see:
   ```text Expected output, roughly
   NAME   TYPE        CLUSTER-IP     EXTERNAL-IP   PORT(S)   AGE
   web    ClusterIP   10.43.112.34   <none>        80/TCP    5s

   NAME   ENDPOINTS                     AGE
   web    10.42.0.21:80,10.42.0.22:80   5s
   ```
   The two addresses under ENDPOINTS are the IPs of your two pods. Compare them with `kubectl get pods -o wide`: they match. (You may also see a warning that `Endpoints` is deprecated. It is harmless and the command still works. The newer way to see the same list is `kubectl get endpointslices -l kubernetes.io/service-name=web`.)

2. **Call the Service by name, from inside the cluster.** Run a throwaway pod that has `curl`, make one request, and delete itself:
   ```bash
   kubectl run tmp --rm -it --image=docker.io/curlimages/curl --restart=Never -- curl http://web
   ```
   You should see the nginx welcome page HTML (`Welcome to nginx!`), then `pod "tmp" deleted`. The pod found your Service by its name because of cluster DNS. Try the full name too:
   ```bash
   kubectl run tmp --rm -it --image=docker.io/curlimages/curl --restart=Never -- curl http://web.default.svc.cluster.local
   ```

3. **Make it reachable from outside with a NodePort.** Edit `service.yaml` and add one line under `spec:`: `type: NodePort`. Apply it, then look at the port Kubernetes chose:
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/service.yaml
   kubectl get svc web
   ```
   The PORT(S) column now reads like `80:31234/TCP`. The number after the colon (here 31234, yours will differ) is the NodePort. First test from the server itself, which needs no firewall change:
   ```bash
   curl http://localhost:31234        # use YOUR port
   ```
   You should get the nginx page. To reach it from another computer you must open that port in the firewall, then use the server's IP (find it with `hostname -I`):
   ```bash
   sudo firewall-cmd --permanent --add-port=31234/tcp && sudo firewall-cmd --reload
   curl http://192.168.1.50:31234     # from the other computer; use YOUR server IP and port
   ```
   If the second `curl` hangs, the port is not open in the firewall. NodePorts work but are clumsy: a different weird number for every app. Ingress is the tidy way.

4. **Open web ports on the server** for Traefik, then change the Service back to plain `ClusterIP` (delete the `type: NodePort` line and re-apply). The Ingress will do the outside-world job from here:
   ```bash
   sudo firewall-cmd --permanent --add-service=http --add-service=https
   sudo firewall-cmd --reload
   kubectl apply -f phase-01-foundations/week-01/web/service.yaml
   ```
   `get svc web` should be back to `ClusterIP`. (If you left the NodePort firewall rule, you can remove it later; it does no harm.)

5. **Write an Ingress.** Save as `phase-01-foundations/week-01/web/ingress.yaml`:
   ```yaml ingress.yaml
   apiVersion: networking.k8s.io/v1
   kind: Ingress
   metadata:
     name: web
   spec:
     rules:
       - host: web.lab.test          # the website name to match
         http:
           paths:
             - path: /               # any path
               pathType: Prefix
               backend:
                 service:
                   name: web         # send to the Service called web
                   port:
                     number: 80
   ```
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/ingress.yaml
   kubectl get ingress
   ```
   You should see the Ingress with the node's IP address in the ADDRESS column. Now test it from the server *without* touching any hosts file, by pretending to be a browser that typed the hostname (`-H "Host: ..."` sets that name):
   ```bash
   curl -H "Host: web.lab.test" http://localhost
   ```
   You should get the nginx page. That proves steps 2 to 5 of the journey work.

   Now step 1 of the journey: teaching a computer that `web.lab.test` means your server. `.test` is a made-up name that no real DNS knows, so you put it in a hosts file on the computer where you will use the browser:
   - Linux and Mac: `sudo nano /etc/hosts`
   - Windows: open Notepad **as administrator** and open `C:\Windows\System32\drivers\etc\hosts`

   Add one line at the bottom, with your server's IP (from `hostname -I`) and the name:
   ```text hosts file line
   192.168.1.50   web.lab.test
   ```
   Save, then open `http://web.lab.test` in the browser. You should see "Welcome to nginx!". If it does not load, the `curl -H` test above tells you whether the problem is the cluster (that failed) or the hosts line and firewall (that worked).

6. **A second app on the same door.** Add another Deployment and Service for a different web server so you can tell them apart (it says "It works!" instead of nginx's page). Generate drafts instead of writing them from scratch:
   ```bash
   mkdir -p phase-01-foundations/week-01/web2
   kubectl create deployment web2 --image=docker.io/library/httpd:2.4 --replicas=1 --dry-run=client -o yaml > phase-01-foundations/week-01/web2/deployment.yaml
   kubectl create service clusterip web2 --tcp=80:80 --dry-run=client -o yaml > phase-01-foundations/week-01/web2/service.yaml
   kubectl apply -f phase-01-foundations/week-01/web2/
   ```
   Check it. The Service should have one endpoint:
   ```bash
   kubectl get deploy,svc,endpoints web2
   ```
   (The generated Deployment labels its pods `app: web2` and the generated Service selects `app: web2`, so they match. `cat` both files if you want to see it.)

   Now add a second rule to `ingress.yaml`: put this right after the first rule, aligned with it (under `rules:`), then re-apply:
   ```yaml second rule
       - host: web2.lab.test
         http:
           paths:
             - path: /
               pathType: Prefix
               backend:
                 service:
                   name: web2
                   port:
                     number: 80
   ```
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/ingress.yaml
   curl -H "Host: web2.lab.test" http://localhost
   curl -H "Host: web.lab.test" http://localhost
   ```
   The first should say `It works!` and the second should return the nginx page: same door, two apps, decided by the hostname. Add `web2.lab.test` to the hosts file line too if you want to use the browser.

7. **Break it: make the Service match nothing.** Edit `web/service.yaml` and change the selector to `app: webb`. Apply, then look:
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/service.yaml
   kubectl get endpoints web
   curl -i -H "Host: web.lab.test" http://localhost
   ```
   The endpoints list is now `<none>`, and Traefik answers `503 Service Unavailable` (the Service has no pods behind it). The pods are healthy; the Service just cannot see them, because the labels no longer match.

   A second, different failure: put the selector back to `app: web`, then change `targetPort` to `8080` and apply. The endpoints are listed again, but now they point at port 8080, where nothing is listening, so you will usually get `502 Bad Gateway` from Traefik, or a refused connection. Compare the three symptoms: 404 (no Ingress rule matched the hostname), 503 (no endpoints), 502 (endpoints exist but the pod is not answering). Write each symptom and the step it pointed at in `notes/mistakes.md`.

8. **Fix it and commit.** Set the selector back to `app: web` and `targetPort` back to `80` (the type should still be plain ClusterIP from step 4), re-apply, and check that the endpoints show two addresses again. Then commit:
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/service.yaml
   kubectl get endpoints web
   cd ~/k8s-lab
   git add phase-01-foundations/week-01 notes && git commit -m "feat(week-01): nginx deployment and service with ingress" && git push
   ```

### Check yourself
:::details What does a Service do that a pod IP cannot?
It gives a permanent name and address that survives pods being replaced, and spreads requests over whichever pods currently match its selector.
:::

:::details Which component actually receives your browser's request, and where does it send it?
Traefik (the ingress controller) receives it on port 80. It reads the Ingress rules, picks the Service that matches the hostname, and the Service sends it to one of its endpoints.
:::

:::details You get a 503 from Traefik. What do you check first?
List the Service's endpoints:

```bash
kubectl get endpoints <service>
```

If the list is empty, the Service's selector does not match any pod's labels.
:::

Docs: svc ing dns k3snet dbgsvc

## Day 5: Config, Secrets, limits and probes
Goal: Make an app configurable and self-healing, and see how Kubernetes enforces resource limits.

:::note
**Outside reading needed today: none.** Everything is on this page. Two exercises pull a small test image (`polinux/stress`) from Docker Hub, which your cluster downloads for you.
:::

### Learn (25 min)

#### Settings should not be baked into the app
If the welcome page text or a database address is written into the container image, changing it means building a new image. Kubernetes lets you keep settings *outside* the image and hand them to the pod when it starts. Two objects do this:
- A **ConfigMap** holds ordinary settings: a card of key-value pairs or a whole file's text.
- A **Secret** holds sensitive values, such as passwords. It works the same way, but be careful about the word "secret": by default the values are only **base64-encoded**, which is a way of writing text, not a lock. Anyone who can read the Secret can decode it in one command, and you will do exactly that in step 2. Secrets are handled with more care by the cluster (not printed in some places, can be locked down with permissions), but never think of one as encrypted, and never commit a real one to git.

Either can reach the app in two ways:
- as **environment variables**: set once, when the container starts. Changing the ConfigMap or Secret later does **not** change a running container's variables. You must restart the pod.
- as **files**: the ConfigMap's keys appear as files in a folder inside the container. When you edit the ConfigMap, the files are updated in the running pod after a short delay (up to about a minute or two).

#### Requests and limits: reserving a table versus a spending cap
Every container can declare two numbers for CPU and for memory:
- A **request** is what you *reserve*. The scheduler (Day 1) only puts the pod on a node that has this much free, like booking a table for four. It is a promise about placement, not a cap on use.
- A **limit** is the cap. Go over a memory limit and the kernel kills the container (status **`OOMKilled`**, "out of memory killed"). Go over a CPU limit and the container is merely slowed down, not killed.

Units: `100m` of CPU means 100 "millicores", a tenth of one core. `128Mi` is 128 mebibytes of memory (about 134 MB).

If a pod asks for more than any node can offer, the scheduler cannot place it and it sits in **`Pending`**.

#### Probes: asking the app "are you OK?"
A **probe** is a check that the kubelet runs against your container on a timer, such as "request `/` and expect a success code". There are two you need today:
- **Liveness probe**: "are you alive, or stuck?" If it fails enough times in a row, the kubelet **restarts the container**. The fix for a frozen app.
- **Readiness probe**: "are you ready for customers?" If it fails, the pod is **removed from the Service's endpoints** (Day 4's list) but **not restarted**. The fix for an app that is still warming up or temporarily overloaded.

(There is also a *startup* probe for very slow starters. You will meet it later.) The one thing to remember: **liveness restarts, readiness hides.**

### Do
Here is the final Deployment you are working towards, so you can see the whole shape first. Do not save it yet: you will build it up in pieces below by editing your Day 3 file, and you can compare at the end.

```yaml deployment.yaml, where you will end up today
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 2
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: nginx
          image: docker.io/library/nginx:stable
          ports:
            - containerPort: 80
          env:
            - name: API_KEY                 # an environment variable inside the container
              valueFrom:
                secretKeyRef:               # whose value comes from a Secret
                  name: web-secret
                  key: API_KEY
          resources:
            requests: {cpu: 50m, memory: 64Mi}   # reserve a small slice
            limits: {memory: 128Mi}              # cap memory at 128 MiB
          readinessProbe:
            httpGet: {path: /, port: 80}
            periodSeconds: 5
          livenessProbe:
            httpGet: {path: /, port: 80}
            initialDelaySeconds: 5
            periodSeconds: 10
          volumeMounts:
            - name: html                    # mount the volume named "html"...
              mountPath: /usr/share/nginx/html   # ...at this folder in the container
      volumes:
        - name: html
          configMap:
            name: web-html                  # ...which is filled from this ConfigMap
```

1. **A ConfigMap as a file.** Make a custom page and turn it into a ConfigMap:
   ```bash
   cd ~/k8s-lab
   echo '<h1>Hello from a ConfigMap, version 1</h1>' > phase-01-foundations/week-01/web/index.html
   kubectl create configmap web-html --from-file=phase-01-foundations/week-01/web/index.html
   kubectl describe configmap web-html
   ```
   You should see `configmap/web-html created`, and the describe shows a key called `index.html` holding your text. Now add the `volumes:` section and the `volumeMounts:` lines from the final file above to your `web/deployment.yaml` (type them), and apply:
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   kubectl rollout status deploy/web
   curl -H "Host: web.lab.test" http://localhost
   ```
   You should see your heading. The ConfigMap key became a file named `index.html` in nginx's folder, replacing nginx's default page. Now change the ConfigMap and time how long the pod takes to notice:
   ```bash
   echo '<h1>Hello from a ConfigMap, version 2</h1>' > phase-01-foundations/week-01/web/index.html
   kubectl create configmap web-html --from-file=phase-01-foundations/week-01/web/index.html --dry-run=client -o yaml | kubectl apply -f -
   kubectl exec deploy/web -- cat /usr/share/nginx/html/index.html
   ```
   Run the last line every ten seconds or so. At first it prints version 1; within about a minute or two it switches to version 2, with no restart. (The `--dry-run ... | kubectl apply -f -` pattern is the standard way to update a ConfigMap from a file.)

2. **A Secret as an environment variable, and why it is not secret.**
   ```bash
   kubectl create secret generic web-secret --from-literal=API_KEY=change-me
   ```
   Now add the `env:` block from the final file to the Deployment and apply it (the pods are replaced because their blueprint changed). Check the variable reached the container:
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   kubectl rollout status deploy/web
   kubectl exec deploy/web -- printenv API_KEY
   ```
   You should see `change-me`. Now look at how Kubernetes stored it, and decode it:
   ```bash
   kubectl get secret web-secret -o yaml
   echo Y2hhbmdlLW1l | base64 -d
   ```
   The YAML shows `API_KEY: Y2hhbmdlLW1l`, which looks scrambled. The `base64 -d` line turns it straight back into `change-me`. That is how thin the protection is: anyone who can run `kubectl get secret` can read it.

   Two more facts to prove to yourself. First, change the Secret and see the running pod ignore it:
   ```bash
   kubectl create secret generic web-secret --from-literal=API_KEY=new-value --dry-run=client -o yaml | kubectl apply -f -
   kubectl exec deploy/web -- printenv API_KEY
   ```
   It still says `change-me`: environment variables are fixed when the container starts. Restarting makes new pods, and after that the value is `new-value`:
   ```bash
   kubectl rollout restart deploy/web
   kubectl rollout status deploy/web
   kubectl exec deploy/web -- printenv API_KEY
   ```
   Second, this Secret exists only in the cluster, not in your repo, on purpose. Remember that: if you wipe the cluster, you must recreate it, or the pods will fail with `CreateContainerConfigError`. Day 7 handles this with a script.

3. **Add requests and limits** to the Deployment (copy the `resources:` block from the final file in), apply, and look at what Kubernetes recorded:
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   kubectl describe pod -l app=web | grep -A4 -E "Limits|Requests"
   ```
   You should see the `128Mi` limit and the `50m` and `64Mi` requests.

4. **Break it: get a pod `OOMKilled`.** nginx will not use much memory, so use a test image whose whole job is to eat it. Save this as `phase-01-foundations/week-01/pods/oom.yaml` and apply it:
   ```yaml oom.yaml
   apiVersion: v1
   kind: Pod
   metadata:
     name: oom
   spec:
     restartPolicy: Never       # do not restart it, so you can read what happened
     containers:
       - name: stress
         image: docker.io/polinux/stress
         command: ["stress"]
         args: ["--vm", "1", "--vm-bytes", "200M", "--vm-hang", "1"]   # try to use 200 MB
         resources:
           limits:
             memory: 100Mi      # but only 100 MiB is allowed
   ```
   ```bash
   kubectl apply -f phase-01-foundations/week-01/pods/oom.yaml
   kubectl get pod oom
   kubectl describe pod oom
   ```
   After a few seconds the status becomes `OOMKilled` (the pod runs, grabs memory, and is killed when it passes 100 MiB). In the describe output look under `State` (or `Last State`): `Reason: OOMKilled` and `Exit Code: 137`. That is how you recognise a memory-limit kill. Delete it:
   ```bash
   kubectl delete pod oom
   ```

5. **Break it: a pod that asks for too much.** Save this as `phase-01-foundations/week-01/pods/big.yaml`, apply it, and look:
   ```yaml big.yaml
   apiVersion: v1
   kind: Pod
   metadata:
     name: big
   spec:
     containers:
       - name: nginx
         image: docker.io/library/nginx:stable
         resources:
           requests:
             cpu: "100"        # one hundred CPU cores. Your machine does not have that.
   ```
   ```bash
   kubectl apply -f phase-01-foundations/week-01/pods/big.yaml
   kubectl get pod big
   kubectl describe pod big
   ```
   The pod stays `Pending` forever. In Events you should see a `FailedScheduling` line saying something like `0/1 nodes are available: 1 Insufficient cpu`. The scheduler looked at the only node, saw it could not reserve 100 cores, and gave up. Delete it:
   ```bash
   kubectl delete pod big
   ```
   Note how different this is from `OOMKilled`: `Pending` means it never started; `OOMKilled` means it started and was killed.

6. **Add probes, then break the liveness probe.** Add the `readinessProbe` and `livenessProbe` blocks from the final file and apply. Both ask nginx for `/`. Then change the **liveness** probe's path to something that does not exist, `/nope`, and apply again:
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   kubectl get pods -w
   ```
   Watch for a minute (stop with Ctrl+C). nginx answers `404` for `/nope`, which counts as a failed probe. After a few failures in a row the RESTARTS column for the new pods climbs from 0 to 1, then 2. Look at why:
   ```bash
   kubectl describe pod -l app=web | grep -E "Liveness|Killing|Unhealthy"
   ```
   You should see `Liveness probe failed: HTTP probe failed with statuscode: 404` and `Container nginx failed liveness probe, will be restarted`. **Liveness restarts.**

   Now the contrast. Put liveness back to `/`, apply, and wait for `kubectl rollout status deploy/web` to finish, so you start from healthy pods. Then change the **readiness** path to `/nope`, apply again, and look:
   ```bash
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   kubectl get pods
   kubectl get endpoints web
   ```
   The new pod shows `0/1` under READY and 0 restarts: it is running but not ready, and it is not in the endpoints list (the old, ready pods are). **Readiness hides.** Put readiness back to `/` and apply.

7. **See real usage.** metrics-server is built into K3s:
   ```bash
   kubectl top pods
   ```
   You should see CPU and memory for each pod, such as `web-xxxx  1m  3Mi`. If you get `Metrics API not available`, wait a minute and retry.

8. **Clean up and commit.** Make sure `web/deployment.yaml` matches the final version at the top (both probes on `/`, `replicas: 2`) and apply it. Save the ConfigMap as a manifest. Do **not** save the Secret; it was created with `kubectl` on purpose, and `*-secret.yaml` is in `.gitignore` as a second guard. Log each failure in `notes/mistakes.md`: its status word and the one field that caused it (`OOMKilled`: memory limit; `Pending`: cpu request; restart loop: liveness path). Then:
   ```bash
   cd ~/k8s-lab
   kubectl apply -f phase-01-foundations/week-01/web/deployment.yaml
   kubectl create configmap web-html --from-file=phase-01-foundations/week-01/web/index.html --dry-run=client -o yaml > phase-01-foundations/week-01/web/configmap.yaml
   git add phase-01-foundations/week-01 notes && git status
   git commit -m "feat(week-01): web config, limits and probes" && git push
   ```
   Check that `git status` lists no password before you commit.

### Check yourself
:::details Why can editing a Secret or ConfigMap not update an environment variable in a running pod?
Environment variables are copied into the container once, when it starts. Files mounted from a ConfigMap are refreshed in the running pod; env vars are not, so you need a restart.
:::

:::details What is the difference between a pod being `Pending` and `CrashLoopBackOff`?
`Pending` means it has not started yet, usually because the scheduler cannot find a node with enough resources. `CrashLoopBackOff` means it started, crashed, and Kubernetes keeps restarting it with longer waits between tries.
:::

:::details Which probe restarts the container, and which removes the pod from a Service?
Liveness restarts. Readiness takes the pod out of the Service's endpoints without restarting it.
:::

:::details What is the difference between a request and a limit?
A request is what the scheduler reserves when placing the pod. A limit is the cap enforced while it runs: over a memory limit means `OOMKilled`, over a CPU limit means slowed down.
:::

Docs: cm sec res probes

## Day 6: Persistent storage and a database
Goal: Run a stateful app and prove its data survives the pod being destroyed.

:::note
**Outside reading needed today: none.** Everything is on this page.
:::

### Learn (25 min)

#### The problem: a container's own disk is a whiteboard
Anything a container writes to its own filesystem vanishes when the container is replaced, and you now know pods get replaced all the time. For a web server that does not matter. For a database it is a disaster: every restart would wipe your data.

The answer is to keep the data somewhere that outlives the pod and plug it into the new pod.

#### Three objects: locker, rental request, locker company
Think of a storage-locker business.
- A **PersistentVolume (PV)** is one actual locker: a real piece of storage.
- A **PersistentVolumeClaim (PVC)** is your rental request: "I need 1 GiB, to be used by one tenant at a time." Your pod refers to the *claim*, never to a specific locker.
- A **StorageClass** is the locker company's rulebook: how to build a locker when a request comes in. This is called **dynamic provisioning**: you ask, and a PV is created for you.

The key idea: the claim, not the pod, owns the data. Delete the pod and the new pod plugs into the same claim and finds the same files.

On K3s the default StorageClass is `local-path`. Its "lockers" are just folders on the server's disk under `/var/lib/rancher/k3s/storage/`. That is simple and fine for a lab, but the data lives on one machine and is not copied anywhere, so it is not safe for data you care about. (Week 6 meets better options.)

Two settings worth knowing:
- **Access mode** `ReadWriteOnce` means one node at a time can write it. Right for a single database.
- **Reclaim policy** `Delete` means that when you delete the claim, the locker and its contents are deleted too. You will prove this in step 7.

local-path also uses `WaitForFirstConsumer`: it does not build the folder until a pod actually needs it. So a new PVC shows `Pending` until something uses it. That is normal, not a fault.

#### Why a database Deployment uses `Recreate`
Normally a Deployment starts the new pod before stopping the old one. A database must never have two copies writing to the same files, so for it you set the strategy to `Recreate`: stop the old, then start the new.

### Do
1. **Look at what storage the cluster offers.**
   ```bash
   kubectl get storageclass
   ```
   You should see one line, roughly `local-path (default)   rancher.io/local-path   Delete   WaitForFirstConsumer`. The `(default)` means claims that do not name a class get this one. `Delete` is the reclaim policy.

2. **Write the claim.** Save as `phase-01-foundations/week-01/db/pvc.yaml` (create the folder first) and apply it:
   ```yaml pvc.yaml
   apiVersion: v1
   kind: PersistentVolumeClaim
   metadata:
     name: db-data
   spec:
     accessModes: [ReadWriteOnce]      # one node at a time
     resources:
       requests:
         storage: 1Gi                  # how much space
   ```
   ```bash
   mkdir -p ~/k8s-lab/phase-01-foundations/week-01/db && cd ~/k8s-lab
   kubectl apply -f phase-01-foundations/week-01/db/pvc.yaml
   kubectl get pvc
   ```
   The STATUS is `Pending`. That is expected: nothing uses it yet, and local-path waits.

3. **Write a PostgreSQL Deployment.** First create its password as a Secret with `kubectl`, never as a file:
   ```bash
   kubectl create secret generic db-secret --from-literal=POSTGRES_PASSWORD=change-me
   ```
   Then type this into `phase-01-foundations/week-01/db/deployment.yaml`:
   ```yaml deployment.yaml
   apiVersion: apps/v1
   kind: Deployment
   metadata:
     name: db
   spec:
     replicas: 1
     strategy:
       type: Recreate                  # never two pods on one volume
     selector:
       matchLabels:
         app: db
     template:
       metadata:
         labels:
           app: db
       spec:
         containers:
           - name: postgres
             image: docker.io/library/postgres:17
             envFrom:
               - secretRef:
                   name: db-secret     # every key in the Secret becomes an env var
             env:
               - name: PGDATA          # keep data in a sub-folder of the mount
                 value: /var/lib/postgresql/data/pgdata
             volumeMounts:
               - name: data
                 mountPath: /var/lib/postgresql/data
         volumes:
           - name: data
             persistentVolumeClaim:
               claimName: db-data      # plug in the claim from step 2
   ```
   `envFrom` is a shortcut: instead of listing variables one by one, it turns *every* key in the Secret into a variable. The official Postgres image reads `POSTGRES_PASSWORD` to set its admin password. `PGDATA` points at a sub-folder because Postgres refuses to start if the mount's top folder already contains something, which a fresh volume can.
   ```bash
   kubectl apply -f phase-01-foundations/week-01/db/deployment.yaml
   kubectl rollout status deploy/db
   kubectl get pvc
   kubectl get pv
   ```
   The claim should now be `Bound`, and `get pv` shows a new volume with a long name like `pvc-8f3a...`. Kubernetes built the locker the moment the pod needed it. If the pod is not Ready, read its log to see why:
   ```bash
   kubectl logs deploy/db
   ```

4. **Put some data in.** Run SQL inside the pod, creating a table and inserting a row, then read it back:
   ```bash
   kubectl exec deploy/db -- psql -U postgres -c "create table t(x int); insert into t values (1);"
   kubectl exec deploy/db -- psql -U postgres -c "select * from t;"
   ```
   You should see `INSERT 0 1` after the first command, then a table with one row: `x` is `1`.

5. **Kill the pod and check the data survived.**
   ```bash
   kubectl delete pod -l app=db
   kubectl get pods -w
   ```
   Wait until the new `db-...` pod is `1/1 Running` (Ctrl+C to stop watching), then query again. If you get a connection error, Postgres is still starting; wait five seconds and retry:
   ```bash
   kubectl exec deploy/db -- psql -U postgres -c "select * from t;"
   ```
   The row is still there. The pod was replaced, but the claim and its data were not.

6. **Find the data on the host.** The locker is just a folder:
   ```bash
   sudo ls /var/lib/rancher/k3s/storage/
   ```
   You should see a folder like `pvc-8f3a..._default_db-data`. (`sudo` is needed because the folder belongs to root.) Look inside it with `sudo ls` and you will see the `pgdata` folder.

7. **Break it: delete the claim and watch the data go.** Delete the Deployment first (so nothing is using the claim), then the claim:
   ```bash
   kubectl delete deploy db
   kubectl delete pvc db-data
   kubectl get pv
   sudo ls /var/lib/rancher/k3s/storage/
   ```
   `get pv` shows no volumes, and the folder is gone (it can take a few seconds). That is the reclaim policy `Delete`. The data survives a *pod* being deleted but not the *claim*. Remember this before you ever delete a PVC.

8. **Commit.** The Secret was made with `kubectl` and is not in the repo. Check `git status` shows no password before you commit:
   ```bash
   cd ~/k8s-lab
   git add phase-01-foundations/week-01/db && git status
   git commit -m "feat(week-01): postgres with a persistent volume claim" && git push
   ```

:::note
If you want a preview of what is next, read about StatefulSets, which exist for exactly this kind of workload. They are optional reading for much later.
:::

### Check yourself
:::details Why can you not safely run 3 replicas of this database Deployment against one local-path volume?
Three database processes writing to the same files would corrupt them. `ReadWriteOnce` and a single folder on one node mean it is built for one writer. Real replicated databases need their own replication, not just more pods.
:::

:::details What would you need before this setup was safe for data you care about?
Backups at the very least: the data sits on one disk on one machine, with no copy. Ideally also replicated storage and a database that handles failover.
:::

:::details What survives when you delete a pod, and what does not survive when you delete the PVC?
The data survives pod deletion because the claim owns it. Deleting the PVC deletes the volume and, with the `Delete` reclaim policy, the data.
:::

Docs: pv sc k3sst sts

## Day 7: Mini project, rebuild and review
Goal: Combine everything into one small app, then prove you can destroy the cluster and rebuild it from git. Allow about 2 to 3 hours.

:::note
**Outside reading: only if something does not match.** This project uses Wiki.js, a wiki that stores its pages in PostgreSQL. The settings below are written from Wiki.js's documented environment variables, but I have not run this exact setup. If the app cannot connect to its database, the place to check the current variable names is the Wiki.js install docs at `docs.requarks.io` (look for the Docker and database sections). Everything else is on this page.
:::

### Learn (20 min)

#### What you are building
Until now you ran single objects. A real app is several objects that depend on each other. Here is the whole picture, and it is Days 3 to 6 joined together:

```text The wiki project
browser → Ingress (wiki.lab.test) → Service "wiki" → wiki pods (the app)
                                                          │ talks to "wiki-db" by name
                                                          ▼
                              Service "wiki-db" → database pod → PVC (the data)

Settings: a ConfigMap (host, port, user, database name)
Password: a Secret, created by a script that is NOT in git
```

Two things are new compared with the last four days:
- **The app finds the database by its Service name.** The app is told `DB_HOST=wiki-db`. Cluster DNS turns that name into the database Service's address (Day 4). That means the database needs its own Service, even though nothing outside the cluster talks to it.
- **Order does not matter as much as you would think.** If the wiki pod starts before the database is ready, it will fail to connect and crash, Kubernetes restarts it, and eventually the database is up and it works. You may see a restart or two. That is the self-healing from Day 5, not a bug.

#### One command to deploy it all: Kustomize
You will keep the project in one folder with a file called `kustomization.yaml` that lists the other files. Then `kubectl apply -k .` (the `-k` means "use Kustomize") applies them all in one go. This is also the thing that makes the rebuild possible: the folder is the whole app. (Kustomize can do much more, such as patching per environment. That is week 2.)

#### Why a script for the password
The password must be in the cluster but not in git. So you write a small script that creates the Secret, keep the script out of git too, and run it by hand after a rebuild. This is a stop-gap: in phase 7 you will meet Sealed Secrets, which let you commit an *encrypted* secret safely.

### Do
Build this in two halves, checking each works before you start the next. That is how you build anything bigger than a pod: one piece, test, next piece.

1. **Prepare the folder, and protect the script first.** Add the script's name to `.gitignore` *before* you write it, so it cannot be committed by accident:
   ```bash
   cd ~/k8s-lab
   echo 'create-secrets.sh' >> .gitignore
   mkdir -p phase-01-foundations/week-01/project && cd phase-01-foundations/week-01/project
   ```

2. **Write the secrets script** and create the Secret. This makes a random database password that only the cluster knows:
   ```bash
   cat > create-secrets.sh <<'EOF'
   #!/usr/bin/env bash
   kubectl create secret generic wiki-secret --from-literal=DB_PASS="$(openssl rand -hex 16)"
   EOF
   chmod +x create-secrets.sh
   ./create-secrets.sh
   ```
   You should see `secret/wiki-secret created`. Run `git status` from the repo root: `create-secrets.sh` must **not** appear. If it does, your `.gitignore` line is missing.

3. **First half: the database.** Write the manifests below. They use the same pieces as Day 6, plus a Service, a readiness probe and resource limits (every container in this project gets probes and limits). Type them yourself using Day 6 as your guide, and compare with the reference solution at the end of this Do section if you get stuck:
   - `db-pvc.yaml`: a 1Gi PersistentVolumeClaim called `wiki-db-data`.
   - `db.yaml`: a Deployment called `wiki-db` (Postgres, `Recreate` strategy, the PVC mounted) **and** a Service called `wiki-db` on port 5432, in one file separated by a line of `---`.

   Apply and check:
   ```bash
   kubectl apply -f db-pvc.yaml -f db.yaml
   kubectl rollout status deploy/wiki-db
   kubectl get pods,svc,pvc
   ```
   You should see the database pod `1/1 Running`, a `wiki-db` Service, and the claim `Bound`. Check the database answers. It should print `accepting connections`:
   ```bash
   kubectl exec deploy/wiki-db -- pg_isready -U wiki
   ```

4. **Second half: the app.** Write:
   - `app-config.yaml`: a ConfigMap with the database settings (host `wiki-db`, port, user, database name, type).
   - `app.yaml`: a Deployment `wiki` for the app, whose container gets the ConfigMap's values as environment variables and the password from the Secret.
   - `service.yaml`: a Service `wiki` that forwards port 80 to the app's port 3000.
   - `ingress.yaml`: an Ingress for `wiki.lab.test`.

   Apply, then watch the app start:
   ```bash
   kubectl apply -f app-config.yaml -f app.yaml -f service.yaml -f ingress.yaml
   kubectl get pods -w
   kubectl logs deploy/wiki -f
   ```
   Wiki.js takes a minute to start. In the logs you should see it connect to the database and then report that it is listening on port 3000 (stop the log with Ctrl+C). The pod may restart once if it came up before the database did. If it keeps crashing, this shows why the last attempt died. A database connection error means the settings or the password do not match:
   ```bash
   kubectl logs deploy/wiki --previous
   ```

   Then add `wiki.lab.test` to your hosts file (Day 4, step 5) and open `http://wiki.lab.test`. You should see Wiki.js's first-run setup page asking you to create an administrator. Use any email and a throwaway password, finish the wizard, and create a page. That proves the whole chain: browser, Ingress, Service, app, database, volume.

5. **Tie it together with Kustomize.** Add `kustomization.yaml` to the project folder listing every manifest, in this order (the database first). Note it does **not** include `create-secrets.sh`, because the Secret is made separately:
   ```yaml kustomization.yaml
   resources:
     - db-pvc.yaml
     - db.yaml
     - app-config.yaml
     - app.yaml
     - service.yaml
     - ingress.yaml
   ```
   Preview what it would send, then apply it. Since everything is already running, you should see `unchanged` on every line:
   ```bash
   kubectl kustomize .
   kubectl apply -k .
   ```

6. **Commit and push, then prove a fresh clone has everything.** Cloning into a new folder and listing it shows what a rebuild would actually have:
   ```bash
   cd ~/k8s-lab
   git add .gitignore phase-01-foundations/week-01/project && git status
   git commit -m "feat(week-01): wiki and database project with kustomize" && git push
   rm -rf /tmp/k8s-lab-check
   git clone git@github.com:you/k8s-lab.git /tmp/k8s-lab-check
   ls /tmp/k8s-lab-check/phase-01-foundations/week-01/project
   ```
   Check `git status` before committing: `create-secrets.sh` must not be listed. The `ls` should show the six manifests and `kustomization.yaml`, but **no** `create-secrets.sh`. That is correct. It lives only in `~/k8s-lab`.

7. **Break it: kill the pods one at a time.** In one terminal run this and leave it running:
   ```bash
   kubectl get pods -w
   ```
   In another terminal:
   ```bash
   kubectl delete pod -l app=wiki
   ```
   A replacement appears and the site comes back after a short wait. Now the database:
   ```bash
   kubectl delete pod -l app=wiki-db
   ```
   The wiki may show errors or restart while the database is away, then recover once the replacement database is ready, and your page is still there (the volume kept the data). Reload `http://wiki.lab.test` to confirm.

8. **The real test: wipe the cluster and rebuild it from git.** Start a timer. This removes K3s and everything in it, including the wiki's data (you will redo the setup wizard):
   ```bash
   sudo /usr/local/bin/k3s-uninstall.sh
   curl -sfL https://get.k3s.io | sudo sh -
   mkdir -p ~/.kube && sudo cp /etc/rancher/k3s/k3s.yaml ~/.kube/config && sudo chown $USER ~/.kube/config
   kubectl config rename-context default lab-k3s
   kubectl get nodes
   ~/k8s-lab/phase-01-foundations/week-01/project/create-secrets.sh
   kubectl apply -k /tmp/k8s-lab-check/phase-01-foundations/week-01/project
   kubectl get pods -w
   ```
   (You do not need to repeat the firewall step from Day 1, because the firewall rules live on the host and survived. You do need the rename, because the fresh `k3s.yaml` names its context `default` again.) Wait for both pods to be `1/1 Running` and reload the site; the setup wizard appears again. Stop the timer. Everything you did by hand since the wipe, other than reinstalling K3s, the secrets script and the `apply`, is a gap in your repo.

9. **Write it up and commit.** In `notes/week-01.md` write the rebuild time and every manual step you needed. In `notes/mistakes.md` list anything that was not in git, since each is a gap to fix:
   ```bash
   cd ~/k8s-lab
   git add notes && git commit -m "notes: week 1 rebuild time and gaps" && git push
   ```

:::details Reference solution: all the manifests (try your own first)
```yaml db-pvc.yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: wiki-db-data
spec:
  accessModes: [ReadWriteOnce]
  resources:
    requests:
      storage: 1Gi
```
```yaml db.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: wiki-db
spec:
  replicas: 1
  strategy:
    type: Recreate
  selector:
    matchLabels:
      app: wiki-db
  template:
    metadata:
      labels:
        app: wiki-db
    spec:
      containers:
        - name: postgres
          image: docker.io/library/postgres:17
          env:
            - name: POSTGRES_USER
              value: wiki
            - name: POSTGRES_DB
              value: wiki
            - name: POSTGRES_PASSWORD
              valueFrom:
                secretKeyRef:
                  name: wiki-secret
                  key: DB_PASS
            - name: PGDATA
              value: /var/lib/postgresql/data/pgdata
          ports:
            - containerPort: 5432
          resources:
            requests: {cpu: 50m, memory: 128Mi}
            limits: {memory: 512Mi}
          readinessProbe:
            exec:
              command: ["pg_isready", "-U", "wiki", "-d", "wiki"]
            periodSeconds: 5
          livenessProbe:
            exec:
              command: ["pg_isready", "-U", "wiki", "-d", "wiki"]
            initialDelaySeconds: 30
            periodSeconds: 15
          volumeMounts:
            - name: data
              mountPath: /var/lib/postgresql/data
      volumes:
        - name: data
          persistentVolumeClaim:
            claimName: wiki-db-data
---
apiVersion: v1
kind: Service
metadata:
  name: wiki-db
spec:
  selector:
    app: wiki-db
  ports:
    - port: 5432
      targetPort: 5432
```
```yaml app-config.yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: wiki-config
data:
  DB_TYPE: postgres
  DB_HOST: wiki-db
  DB_PORT: "5432"
  DB_USER: wiki
  DB_NAME: wiki
```
```yaml app.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: wiki
spec:
  replicas: 1
  selector:
    matchLabels:
      app: wiki
  template:
    metadata:
      labels:
        app: wiki
    spec:
      containers:
        - name: wiki
          image: ghcr.io/requarks/wiki:2
          ports:
            - containerPort: 3000
          envFrom:
            - configMapRef:
                name: wiki-config
          env:
            - name: DB_PASS
              valueFrom:
                secretKeyRef:
                  name: wiki-secret
                  key: DB_PASS
          resources:
            requests: {cpu: 100m, memory: 256Mi}
            limits: {memory: 768Mi}
          readinessProbe:
            httpGet: {path: /, port: 3000}
            initialDelaySeconds: 20
            periodSeconds: 10
          livenessProbe:
            httpGet: {path: /, port: 3000}
            initialDelaySeconds: 60
            periodSeconds: 20
            failureThreshold: 5
```
```yaml service.yaml
apiVersion: v1
kind: Service
metadata:
  name: wiki
spec:
  selector:
    app: wiki
  ports:
    - port: 80
      targetPort: 3000
```
```yaml ingress.yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: wiki
spec:
  rules:
    - host: wiki.lab.test
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: wiki
                port:
                  number: 80
```
:::

### Check yourself: say it in your own words
Without looking at your notes, explain what happens between running `kubectl apply -f deployment.yaml` and a container starting. Try it out loud first. When you are done, open the answer and compare.

:::details The answer: from `kubectl apply` to a running container
1. `kubectl` sends your YAML to the **API server**, which checks you are allowed and that the YAML is valid.
2. The API server saves the Deployment in the **datastore** (SQLite on K3s, etcd on kubeadm). Now it exists as desired state.
3. The **Deployment controller** (in the controller manager) notices a new Deployment and creates a **ReplicaSet**.
4. The **ReplicaSet controller** notices the ReplicaSet has fewer pods than it wants and creates **Pod objects**. They exist in the datastore but are not assigned to a node yet.
5. The **scheduler** notices pods with no node, picks a suitable node for each, and records that choice.
6. The **kubelet** on that node notices a pod assigned to it, asks **containerd** to pull the image and start the container, and then reports the pod's status back to the API server.
Notice that nobody commands anyone: every component watches the API server and reacts to what it sees. That is the controller loop from Day 3, repeated at every step.
:::

### What comes next
- Week 2 starts with everyday git on the commits you have just made, then branches, bisect, `kubectl` speed, a terminal editor, Helm and Kustomize, and ends with the phase 1 gate: rebuilding lab-k3s from git.
- Phase 2 (weeks 3 to 7) goes deeper into workloads, scheduling, networking and storage on the same lab-k3s.
- Week 8 builds the multi-node `lab-kubeadm` cluster by hand.

Docs: kust k3sun gbook


---
week: 27
phase: 7
title: Argo CD install and first sync
short: Install and first sync
cluster: lab-k3s
branch: phase-07/week-27-argocd
summary: Install Argo CD on lab-k3s. Define an Application that points at a folder in your repo, sync it, then change the repo and watch the cluster follow. Turn on self-heal and delete something by hand to see it come back. Learn the app-of-apps pattern or ApplicationSets.
lede: You install Argo CD on lab-k3s from a pinned manifest, give it read-only access to k8s-lab, and hand it your phase 1 app. You change the repo and watch the cluster follow, break the cluster by hand and watch it heal, and finish with one root Application that brings up every app on the cluster.
links: ogo argo auto boot
---
This week starts the GitOps phase. Until now *you* have been the thing that makes the cluster match the repo: you edit a file, then run `kubectl apply`. GitOps hands that job to a program running inside the cluster. You commit; it notices, applies, and keeps applying, so the cluster can't quietly drift away from git. This week the program is **Argo CD**, on lab-k3s. Next week you add **Flux** on lab-kubeadm and compare.

From this week, changes to apps on lab-k3s go through git, not `kubectl apply`. Argo CD's own objects use the API version `argoproj.io/v1alpha1`. That looks alarming, but it has been the stable, production API for years; the project simply never renamed it. Each day explains the idea before you touch anything; what you need from earlier weeks is the repo layout (`apps/web` and `apps/podinfo` from week 2, `apps/shop` from week 3, `apps/db` from week 6) and the apps on lab-k3s.

:::note
**Outside reading this week: none.** Every day is self-contained, including how to find the current Argo CD release without leaving the terminal. The links at the bottom of each day are extras.
:::

### What you'll have by Sunday
- Argo CD installed from `clusters/lab-k3s/argocd/`, with the CLI on the host and the admin password changed.
- Applications for `web`, `shop` and `podinfo` with automated sync, self-heal and prune.
- A root Application (app of apps) and an ApplicationSet experiment, with a bootstrap procedure in `notes/week-27.md`.

### This week's git habit
- Work on the branch `phase-07/week-27-argocd`, created on Day 1.
- Every day ends with a commit, for example `feat: argo application for web`.
- From Day 3, changes to what runs on lab-k3s reach the cluster only by merging to `main`: branch, commit, pull request, merge.
- Never commit the deploy key's private half or any password.

## Day 1: GitOps and installing Argo CD
Goal: Understand the GitOps principles and Argo CD's parts, and install a pinned version with the CLI.

:::note
**Outside reading needed today: none.** You need the current Argo CD release number; step 1 gets it with `gh` from the terminal, so you don't need to open the releases page.
:::

### Learn (30 min)

#### The problem: the repo says one thing, the cluster another
Since week 1 the rule has been "the file in git is the truth". But nothing *enforces* it. You forget to apply a change; someone runs `kubectl scale` during an incident and never puts it back; a test object lingers for months. Each time, the cluster drifts a little further from git, and the day you need to rebuild from the repo you get a slightly different cluster. The cause is simple: a human is the only link between git and the cluster, and humans forget.

#### The thermostat
GitOps replaces the forgetful human with a **thermostat**.
- You set the temperature on the dial: that's a commit to git. You never touch the radiator yourself.
- The thermostat (a controller in the cluster) keeps measuring the room (the live cluster) and comparing it with the dial (git).
- If the room is too cold, it turns the heating on; if someone opens a window (a manual change), it notices and corrects it.

It's the same controller loop you met in week 1 (desired state, actual state, close the gap), one level up: the desired state is now a folder in git instead of an object in the API server.

Where the thermostat breaks down: a thermostat corrects instantly and has one number to track. A GitOps controller checks git every few minutes and compares hundreds of objects, and some fields (like a replica count an autoscaler changes) you'll tell it to leave alone.

#### The four GitOps principles
The OpenGitOps project wrote the idea down as four principles:
1. **Declarative**: the desired state is described (YAML), not scripted as steps.
2. **Versioned and immutable**: it's stored in git, so every change is a commit with an author, a time and an undo.
3. **Pulled automatically**: an agent pulls the desired state from git. Nobody pushes it into the cluster.
4. **Continuously reconciled**: the agent keeps comparing and correcting, not just once at deploy time.

#### Push versus pull: why the direction matters
A classic CI pipeline **pushes**: after tests pass, the CI server runs `kubectl apply` against the cluster. For that, the CI server needs admin credentials to your cluster, stored somewhere on the internet, and it only acts when a pipeline runs. If someone changes the cluster by hand, the pipeline never notices.

GitOps **pulls**: the agent runs inside the cluster and reads from git. Credentials to the cluster never leave the cluster; the agent only needs *read* access to git. And because it reconciles continuously, it notices manual changes too.

```text Push vs pull
PUSH:  you ─commit─▶ git ─webhook─▶ CI server ──kubectl apply (admin creds!)──▶ cluster
PULL:  you ─commit─▶ git ◀──reads every few minutes── agent inside the cluster ──applies──▶ cluster
```
A CI pipeline running `kubectl apply` breaks principle 3 (it pushes) and usually principle 4 (it only acts once).

#### Argo CD's parts
Argo CD is several programs in namespace `argocd`, each with one job:

| Component | Job |
|---|---|
| `argocd-repo-server` | clones git repos and **renders** manifests: plain YAML, Kustomize or Helm, into final YAML |
| `argocd-application-controller` | the thermostat: compares rendered YAML with the live cluster, reports status, and syncs |
| `argocd-server` | the API and the web UI; the `argocd` CLI talks to it |
| `argocd-applicationset-controller` | generates Applications from templates (Day 5) |
| `argocd-redis` | a cache, so the repo isn't re-rendered constantly |
| `argocd-dex-server` | single sign-on, if you configure it (you won't) |
| `argocd-notifications-controller` | sends messages on events (not used here) |

Newer releases may add more (for example a commit server for an optional feature). That's fine; the first three are the heart.

#### The Application: a pointer
The object you'll write every day is an **Application**: "this repo, at this revision, at this path, goes to this cluster and namespace". Argo CD reports two separate things about it:
- **Sync status**: does the live cluster match git? `Synced` or `OutOfSync`.
- **Health**: is what's running actually working? `Healthy`, `Progressing`, `Degraded`, `Missing`...

They're independent: a Deployment can be `Synced` (matches git exactly) and `Degraded` (git asks for an image tag that doesn't exist).

#### Installing: pinned, and server-side
Argo CD publishes one big `install.yaml` per release. Two rules:
- **Pin a version.** The `stable` branch moves. Download the file for a specific tag into your repo, like you did for KubeVirt in week 22, so you know exactly what's installed and can upgrade on purpose.
- **Apply server-side.** Normal (client-side) `kubectl apply` stores a full copy of each object in an annotation called `last-applied-configuration`. Some Argo CD CRDs are so large that this copy goes over the 262144-byte annotation limit. Server-side apply (`--server-side`) doesn't use that annotation. `--force-conflicts` lets it take over fields if you re-apply later.

#### Words you just met

| Word | Plain meaning |
|---|---|
| GitOps | An agent in the cluster keeps it matching a git repo |
| Reconcile | Compare desired with actual and close the gap, repeatedly |
| Push / pull deploy | CI applies to the cluster / an agent in the cluster fetches from git |
| Application | Argo CD's pointer: repo + revision + path → cluster + namespace |
| Sync status | Does live match git? `Synced` / `OutOfSync` |
| Health | Is it working? `Healthy` / `Progressing` / `Degraded` |
| Server-side apply | Apply where the API server tracks field ownership, no big annotation |

### Do
1. **Start the branch and pin the install manifest.** Find the latest release with `gh`:
   ```bash
   kubectl config use-context lab-k3s
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-07/week-27-argocd
   gh release list -R argoproj/argo-cd --limit 6
   ```
   You should see a list like `v3.6.7  Latest  v3.6.7  2026-12-...` with some `-rc` pre-releases mixed in. Choose the one marked `Latest` (never an `-rc`), and use it below:
   ```bash
   ARGO_VERSION=v3.6.7        # the Latest tag you just saw
   mkdir -p clusters/lab-k3s/argocd && cd clusters/lab-k3s/argocd
   curl -fL -o install.yaml https://raw.githubusercontent.com/argoproj/argo-cd/${ARGO_VERSION}/manifests/install.yaml
   echo $ARGO_VERSION > VERSION
   grep -c '^kind:' install.yaml
   cd ~/k8s-lab
   ```
   You should see a count of a few dozen objects. If `curl` prints `404`, the tag is wrong (check the `v` prefix).

2. **Install and wait.**
   ```bash
   kubectl create namespace argocd
   kubectl apply -n argocd --server-side --force-conflicts -f clusters/lab-k3s/argocd/install.yaml
   kubectl -n argocd rollout status deploy/argocd-server
   kubectl -n argocd get pods
   ```
   You should see many `... serverside-applied` lines, then `deployment "argocd-server" successfully rolled out`, and something like:
   ```text Expected output, roughly
   NAME                                                READY   STATUS    RESTARTS   AGE
   argocd-application-controller-0                     1/1     Running   0          90s
   argocd-applicationset-controller-6b9c...            1/1     Running   0          90s
   argocd-dex-server-7d4f...                           1/1     Running   0          90s
   argocd-notifications-controller-5c8d...             1/1     Running   0          90s
   argocd-redis-6f7b...                                1/1     Running   0          90s
   argocd-repo-server-8a2e...                          1/1     Running   0          90s
   argocd-server-4b1c...                               1/1     Running   0          90s
   ```
   Match each pod to the table in Learn. The application controller is a StatefulSet (hence `-0`). If a pod is `ImagePullBackOff`, describe it (put the pod's name in place of `<name>`) to see the image; usually it's a temporary registry problem, so wait and check again:
   ```bash
   kubectl -n argocd describe pod <name>
   ```

3. **Install the CLI at the same version and log in.**
   ```bash
   curl -fL -o /tmp/argocd https://github.com/argoproj/argo-cd/releases/download/${ARGO_VERSION}/argocd-linux-amd64
   mkdir -p ~/.local/bin && install -m 0755 /tmp/argocd ~/.local/bin/argocd && argocd version --client
   echo "export ARGOCD_OPTS='--port-forward-namespace argocd'" >> ~/.bashrc && source ~/.bashrc
   argocd admin initial-password -n argocd
   argocd login --port-forward --insecure --username admin
   argocd account update-password
   kubectl -n argocd delete secret argocd-initial-admin-secret
   argocd version
   ```
   How to read it: `argocd version --client` prints your version. `admin initial-password` prints a random password (from the `argocd-initial-admin-secret` Secret) and a note to delete the Secret once changed. `login` asks for that password and says `'admin:login' logged in successfully`. `--port-forward` makes the CLI open a temporary tunnel to `argocd-server` for each command, so you don't need an Ingress; `ARGOCD_OPTS` adds `--port-forward-namespace argocd` to every command for you. `update-password` asks for the current and a new password; store the new one in your password manager. The final `argocd version` shows client **and** server, which should be the same release.

   If login says `connection refused` or hangs, check `argocd-server` is Running and that this prints the option in your shell:
   ```bash
   echo $ARGOCD_OPTS
   ```

4. **Open the UI.** In a second terminal:
   ```bash
   kubectl -n argocd port-forward svc/argocd-server 8080:443
   ```
   Browse to `https://localhost:8080` on the host. From your laptop, open a tunnel first and browse on the laptop instead (replace `user@host` with how you normally log in to the host):
   ```bash
   ssh -L 8080:localhost:8080 user@host
   ```
   Accept the self-signed certificate warning, and log in as `admin`. You should see an empty "Applications" page. Leave the port-forward running while you use the UI; `Ctrl+C` stops it.

5. **See why server-side apply is needed**, without changing anything:
   ```bash
   kubectl apply --dry-run=server -n argocd -f clusters/lab-k3s/argocd/install.yaml 2>&1 | grep -i 'too long' | head -3
   ```
   You should see at least one line like `The CustomResourceDefinition "applicationsets.argoproj.io" is invalid: metadata.annotations: Too long: may not be more than 262144 bytes`. That's client-side apply trying to store the whole CRD in the `last-applied-configuration` annotation. If you see nothing, your release's CRDs happen to fit; the docs still recommend server-side apply, so keep it.

6. **Break it on purpose: take the API server away.**
   ```bash
   kubectl -n argocd scale deploy argocd-server --replicas=0
   argocd app list
   ```
   You should see an error after a few seconds, something like `FATA[0005] ... error creating port forward: ... no pods found` or `connection refused`. What it teaches: the CLI and UI only talk to `argocd-server`. The application controller doesn't need it, so syncing would carry on (you'll see that once you have apps). Restore it:
   ```bash
   kubectl -n argocd scale deploy argocd-server --replicas=1
   kubectl -n argocd rollout status deploy/argocd-server
   argocd app list
   ```
   The last command prints an empty table header: working again.

7. **Commit.**
   ```bash
   git add clusters/lab-k3s/argocd && git commit -m "feat: argo cd pinned install"
   ```

:::details Stuck? What a good install looks like
Listing the pods should show the application controller, applicationset controller, repo-server, server, Redis, notifications and Dex pods Running (newer releases may add components):
```bash
kubectl -n argocd get pods
```
`argocd version` should print the same release for client and server. If `argocd login --port-forward` fails, check the pods first, then that `ARGOCD_OPTS` is exported in this shell.
:::

### Check yourself

:::details What are the four OpenGitOps principles, and which ones does a CI pipeline running `kubectl apply` break?
Declarative; versioned and immutable; pulled automatically; continuously reconciled. A CI pipeline that applies breaks "pulled" (it pushes, with cluster credentials outside the cluster) and usually "continuously reconciled" (it acts once per pipeline run and never notices drift).
:::

:::details Which Argo CD component renders your Kustomize overlays?
The repo-server. It clones the repo and runs the Kustomize (or Helm) rendering; the application controller then compares the result with the cluster.
:::

:::details Why pin the install manifest to a version?
So the repo records exactly what's installed, a reinstall gives the same thing, and upgrades happen when you choose, after reading what changed, not whenever the `stable` branch moves.
:::

:::details Can an Application be `Synced` and `Degraded` at the same time?
Yes. Synced means the live objects match git; Degraded means they don't work (for example a crash-looping pod). Git can faithfully describe something broken.
:::

Docs: ogo argo argoarch

## Day 2: Connect the repo and sync a first Application
Goal: Give Argo CD read-only access to k8s-lab with a deploy key, create an Application for the web app, and sync a change from git.

:::note
**Outside reading needed today: none.** Everything you need, including how Argo CD stores the repo key, is on this page.
:::

### Learn (20 min)

#### The problem: Argo CD can't read a private repo
Your `k8s-lab` repo is private. The repo-server needs to clone it, so it needs a key. You could give it your own SSH key, but your key can push to every repo you own. If the cluster were ever compromised, so would all your GitHub repos be. You want the smallest key that does the job.

#### The deploy key: a key to one door
A **deploy key** is an SSH key that GitHub attaches to **one repository**, not to your account. By default it's **read-only**. That's exactly what a pull-based agent needs: read this one repo, nothing else. Think of it as a key cut for a single letterbox: it opens that box and no other door in the building, and it can't put anything in.

You generate a fresh key pair on the host, give GitHub the public half, and give Argo CD the private half. Argo CD stores repository credentials as ordinary Kubernetes Secrets in `argocd`, marked with the label `argocd.argoproj.io/secret-type: repository` so it knows what they are. `argocd repo add` creates that Secret for you.

GitHub's SSH host keys are already trusted by Argo CD out of the box (they're in a ConfigMap called `argocd-ssh-known-hosts-cm`), so you don't have to add them.

#### An Application, field by field
```yaml clusters/lab-k3s/argocd/apps/web.yaml, annotated
apiVersion: argoproj.io/v1alpha1         # stable despite the name
kind: Application
metadata:
  name: web
  namespace: argocd                      # Applications live in Argo CD's namespace, not the app's
spec:
  project: default                       # which AppProject's rules apply (Day 4)
  source:                                # WHERE the desired state is
    repoURL: git@github.com:YOUR-USER/k8s-lab.git   # must match the repo you added
    targetRevision: main                 # branch, tag or commit to follow
    path: apps/web/overlays/lab-k3s      # folder to render (Kustomize, because it has a kustomization.yaml)
  destination:                           # WHERE it goes
    server: https://kubernetes.default.svc   # "the cluster Argo CD itself runs in"
    namespace: web                       # default namespace for objects without one
  syncPolicy:
    syncOptions:
      - CreateNamespace=true             # create "web" if it doesn't exist
    # no "automated:" block yet: Argo CD only REPORTS differences; you press sync
```

`https://kubernetes.default.svc` is the in-cluster address of the API server, the same one every pod can reach. Argo CD can also deploy to other clusters, but you'll keep one Argo CD per cluster.

#### Manual sync first
With no `automated` block, Argo CD compares and reports, but changes nothing until you say "sync". It's like a thermostat that shows "room is 2° too cold" and waits for you to press a button. That's the safest way to start, because you see every change before it happens.

Four commands you'll use constantly:

```bash
argocd app get web       # status summary, and each object with its sync and health status
argocd app diff web      # what a sync WOULD change, like kubectl diff; empty means Synced
argocd app sync web      # apply the rendered manifests now
argocd app history web   # one row per sync, with the commit it applied
```

Argo CD records the commit it synced in the Application's `status.sync.revision` and in that history.

#### When does Argo CD notice a commit?
By default it checks the repo about every **3 minutes**. This makes it check right now:

```bash
argocd app get web --refresh
```

(A GitHub webhook would make it instant, but GitHub would need to reach your lab from the internet.)

#### Words you just met

| Word | Plain meaning |
|---|---|
| Deploy key | An SSH key attached to one GitHub repo, read-only by default |
| Repository Secret | The Secret in `argocd` holding a repo's URL and key |
| `targetRevision` | Which branch, tag or commit an Application follows |
| `kubernetes.default.svc` | The in-cluster address of the cluster's own API server |
| Sync | Apply the rendered manifests to the cluster |
| Refresh | Re-check git (and the cluster) now instead of waiting |

### Do
1. **Create a deploy key and give it to GitHub and Argo CD.**
   ```bash
   ssh-keygen -t ed25519 -N '' -C argocd-lab-k3s -f ~/.ssh/argocd-k8s-lab
   gh repo deploy-key add ~/.ssh/argocd-k8s-lab.pub -R $(gh api user -q .login)/k8s-lab --title argocd-lab-k3s
   argocd repo add git@github.com:$(gh api user -q .login)/k8s-lab.git --ssh-private-key-path ~/.ssh/argocd-k8s-lab
   argocd repo list
   kubectl -n argocd get secret -l argocd.argoproj.io/secret-type=repository
   ```
   You should see `Deploy key added to ...` (gh adds it read-only unless you pass `--allow-write`), `Repository 'git@github.com:you/k8s-lab.git' added`, then a table with `STATUS Successful`, and one Secret named like `repo-1234567890`. `-N ''` made a key without a passphrase, because a program has to use it unattended. If `STATUS` says `Failed` with `permission denied (publickey)`, the public key went to a different repo. List the repo's deploy keys (use your own user name):
   ```bash
   gh repo deploy-key list -R you/k8s-lab
   ```

   The private key now lives in a Secret in `argocd`, and in `~/.ssh` on the host. Never commit it; week 29 handles secrets in git.

2. **Remove what you applied by hand in week 2**, so Argo CD starts from a clean slate and you can watch it create everything:
   ```bash
   kubectl delete -k apps/web/overlays/lab-k3s
   kubectl get ns web
   ```
   You should see the objects deleted. If the overlay includes the Namespace, `get ns web` says `NotFound` (or `Terminating` for a few seconds).

3. **Write the Application and sync it.** Save the annotated `web.yaml` above (comments optional) with your GitHub user name, then:
   ```bash
   kubectl apply -f clusters/lab-k3s/argocd/apps/web.yaml
   argocd app get web
   argocd app diff web
   argocd app sync web && argocd app wait web --health
   kubectl -n web get deploy,pods
   ```
   You should see roughly:
   ```text Expected output, roughly
   Name:               argocd/web
   Project:            default
   Sync Status:        OutOfSync from main (3e1a9c2)
   Health Status:      Missing

   GROUP  KIND        NAMESPACE  NAME  STATUS     HEALTH   HOOK  MESSAGE
          Service     web        web   OutOfSync  Missing
   apps   Deployment  web        web   OutOfSync  Missing
   ```
   Your list also has the Namespace, ConfigMap and Ingress from week 2. How to read it: `OutOfSync from main (3e1a9c2)` means "git at commit 3e1a9c2 says these should exist and they don't". `Missing` health means "not in the cluster at all". `app diff` then prints the whole objects as additions. After `sync` and `wait`, `kubectl` shows the Deployment and its pods `Running`, and `argocd app get web` says `Synced` and `Healthy`. Also open the UI: the `web` tile shows the same, and clicking it draws the tree Deployment → ReplicaSet → Pods.

   If `app get` shows `ComparisonError` with `repository not accessible`, the `repoURL` doesn't exactly match the repo you added (check `git@` vs `https://` and the user name).

4. **Change the repo and watch the cluster follow.** Set replicas to 3 in the overlay and commit straight to `main`. This is the one time this week you push directly to main, to see the flow with nothing in the way:
   ```bash
   git stash -u          # park today's uncommitted files; they come back below
   git switch main && git pull
   # edit apps/web/overlays/lab-k3s/kustomization.yaml: set the replica count to 3
   git commit -am "feat: web 3 replicas" && git push
   argocd app get web --refresh
   argocd app diff web
   argocd app sync web && kubectl -n web get deploy
   git switch phase-07/week-27-argocd && git merge main && git stash pop
   ```
   You should see `OutOfSync` again after the refresh, a diff showing `replicas: 2` → `replicas: 3` (with `-`/`+` lines), then `READY 3/3`. The new commit's short hash appears in `app get`. Now look at the history:
   ```bash
   argocd app history web
   ```
   Two rows, one per sync, each with its commit. That's your deployment log.

5. **Break it on purpose: a wrong path.** Change the Application's path to `apps/web/overlay/lab-k3s` (missing `s`), apply, and look:
   ```bash
   kubectl apply -f clusters/lab-k3s/argocd/apps/web.yaml
   argocd app get web --refresh
   ```
   You should see `Sync Status: Unknown` and a condition like `ComparisonError: Failed to load target state: ... apps/web/overlay/lab-k3s: app path does not exist`. The UI shows a red banner on the app. Your pods keep running: Argo CD can't work out the desired state, so it changes nothing. Fix the path and apply again; `app get` returns to `Synced`.

6. **Commit.**
   ```bash
   git add clusters/lab-k3s/argocd && git commit -m "feat: argo application for web"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml clusters/lab-k3s/argocd/apps/web.yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: web
  namespace: argocd
spec:
  project: default
  source:
    repoURL: git@github.com:YOUR-USER/k8s-lab.git
    targetRevision: main
    path: apps/web/overlays/lab-k3s
  destination:
    server: https://kubernetes.default.svc
    namespace: web
  syncPolicy:
    syncOptions:
      - CreateNamespace=true
```
:::

### Check yourself

:::details Why use a read-only deploy key rather than your own SSH key?
It opens one repo and can't push. If the cluster or the Secret leaked, the attacker could read `k8s-lab` and nothing else, and couldn't change it. Your own key could push to every repo you own.
:::

:::details What did `argocd app diff` show before the replica change was synced?
The Deployment's `replicas` line changing from 2 to 3, as a `-` line and a `+` line. Nothing else, because nothing else differed.
:::

:::details Where does Argo CD record which commit is deployed?
In the Application's status (`status.sync.revision`, shown by `argocd app get web`) and its history, one entry per sync with its commit. Read the history with:

```bash
argocd app history web
```

It is also in the UI.
:::

:::details Why did the pods keep running when the path was wrong?
Argo CD couldn't render a desired state, so it had nothing to compare and changed nothing. A comparison error stops syncing; it doesn't delete anything.
:::

Docs: argo argorepo argoapp

## Day 3: Automated sync, self-heal and prune
Goal: Let Argo CD apply changes by itself, undo manual changes, and delete what's removed from git.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (20 min)

#### The problem: a thermostat you still have to press
Yesterday Argo CD *noticed* every difference but waited for you to press sync. That's useful for learning, but it means a human is still the link between git and the cluster. Today you turn on the three switches that remove you from that loop.

#### Three switches, three kinds of difference
There are three ways the live cluster can differ from git, and one switch for each:

| Difference | Example | Switch that fixes it |
|---|---|---|
| Git changed, cluster didn't yet | you merged `replicas: 4` | `automated` (sync by itself) |
| Cluster changed, git didn't | someone ran `kubectl scale` | `selfHeal: true` |
| Something was removed from git | you deleted a ConfigMap file | `prune: true` |

```yaml The sync policy, annotated
spec:
  syncPolicy:
    automated:          # sync whenever git's rendered state differs from the cluster
      prune: true       # also DELETE objects that are no longer in git
      selfHeal: true    # also sync when the CLUSTER changes, not only when git does
    syncOptions:
      - CreateNamespace=true
```

#### `automated`: the thermostat acts on its own
When Argo CD sees a new commit with a different rendered result (on its ~3 minute check, or a refresh), it syncs straight away. Without `selfHeal`, it only does this when *git* changes.

#### `selfHeal`: put it back
Argo CD watches the live objects, so it sees a manual change within seconds. Without `selfHeal` it marks the app `OutOfSync` and leaves the change in place. With `selfHeal` it syncs again, reverting the change. It's the thermostat closing a window someone opened. This is what makes "git is the only lever" real: a `kubectl edit` survives for a few seconds at most.

#### `prune`: the risky direction
If you delete `configmap.yaml` from git, what should happen to the ConfigMap in the cluster? Without `prune`, nothing: Argo CD marks it "requires pruning" and leaves it, because maybe you deleted the file by accident. With `prune`, it's deleted. Prune is off by default because deleting is the direction you can't undo: a mistaken `git rm` of a whole folder would delete real workloads (and, for a PVC, real data).

Argo CD only prunes objects it is **tracking**, the ones it created or adopted for this Application (it marks them with a tracking annotation). It never deletes random things in the namespace that it didn't manage.

#### Who owns a field: `ignoreDifferences`
Sometimes something *else* is supposed to change a field. A HorizontalPodAutoscaler changes a Deployment's `replicas`; with `selfHeal` on, Argo CD would fight it, setting replicas back to the git value every time the HPA scales. `ignoreDifferences` tells Argo CD "don't compare this field":

```yaml Letting something else own replicas
spec:
  ignoreDifferences:
    - group: apps                # API group of the kind (Deployment is in "apps")
      kind: Deployment
      jsonPointers:
        - /spec/replicas         # the path to the field, JSON-pointer style
```

#### The new workflow
From now on, to change an app on lab-k3s: **branch, change, pull request, merge to `main`**, and Argo CD does the rest. The pull request is your review step and your audit log; `argocd app history` links each deploy to a commit.

One gap remains today: the Application objects themselves (`web.yaml`) aren't managed by Argo CD yet, so changes to them are still applied by hand. Day 5 fixes that.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Automated sync | Argo CD syncs by itself when git's desired state changes |
| Self-heal | Argo CD also syncs when the live cluster drifts, reverting manual changes |
| Prune | Delete tracked objects that are no longer in git |
| Drift | Any difference between the live cluster and git |
| `ignoreDifferences` | Fields Argo CD should not compare, because something else owns them |
| Tracking annotation | The mark Argo CD puts on objects it manages for an Application |

### Do
1. **Turn on automation.** Add the `automated` block (annotated above) to `clusters/lab-k3s/argocd/apps/web.yaml`. Commit, push, open a pull request and merge it, then apply the Application by hand once (it isn't managed by Argo CD itself yet):
   ```bash
   git add clusters/lab-k3s/argocd/apps/web.yaml && git commit -m "feat: automated sync for web"
   git push -u origin phase-07/week-27-argocd
   gh pr create --fill --base main && gh pr merge --merge
   kubectl apply -f clusters/lab-k3s/argocd/apps/web.yaml
   argocd app get web | head -12
   ```
   You should see `Sync Policy: Automated (Prune)` in the summary, and `Synced`/`Healthy`. You can keep working on the same branch afterwards; `gh pr merge --merge` doesn't delete it unless you pass `--delete-branch`.

2. **Drift by hand and watch it come back.** In one terminal, watch the Deployment:
   ```bash
   kubectl -n web get deploy -w
   ```
   In another terminal, scale it down by hand:
   ```bash
   kubectl -n web scale deploy/web --replicas=1
   ```
   You should see `READY` drop towards `1/1`, then within a few seconds the desired count jump back to 3 (`1/3`, `2/3`, `3/3`). Now delete the whole Deployment:
   ```bash
   kubectl -n web delete deploy web
   ```
   The watch shows it disappear and reappear with a fresh `AGE` within seconds. Stop the watch, and read the log of what happened:
   ```bash
   argocd app history web
   ```
   Self-heal syncs don't always add a row here (they re-apply the same commit); the UI's app page shows the most recent sync operation and its reason. Predict before each command what you'll see; write in `notes/week-27.md` anything you got wrong.

3. **Prune: add, then remove, an object through git.** On your branch, add a small ConfigMap to the overlay (`apps/web/overlays/lab-k3s/configmap.yaml`, name `web-extra`, one key, listed in the overlay's `kustomization.yaml`). Pull request, merge, then:
   ```bash
   argocd app get web --refresh && kubectl -n web get cm web-extra
   ```
   You should see it created. Now remove the file and its line in a second pull request, merge, refresh, and check again: `Error from server (NotFound)`. Prune deleted it.

   Then turn prune off to see the difference: set `prune: false` in `web.yaml` and apply it by hand (no need for a PR for this experiment, but put it back afterwards):
   ```bash
   kubectl apply -f clusters/lab-k3s/argocd/apps/web.yaml
   ```
   Add and remove the ConfigMap again through two pull requests. This time it stays in the cluster after the removal, and `argocd app get web` lists it as `OutOfSync` with a note that it requires pruning; the UI shows a small "prune" marker on its box. Delete it from the UI with **Sync** and the **Prune** box ticked, then set `prune: true` again and apply.

4. **Explore the UI.** Open the `web` app and click the Deployment box. Look at the tabs: **Summary**, **Live manifest**, **Desired manifest**, **Diff** and **Events**. Then click a Pod and open **Logs**. Everything you used `kubectl` for is here too, which is why the course starts with Argo CD.

5. **Break it on purpose: an edit that self-heal removes, and one it doesn't.**
   ```bash
   kubectl -n web set env deploy/web DEBUG=1
   sleep 10; kubectl -n web get deploy web -o jsonpath='{.spec.template.spec.containers[0].env}{"\n"}'
   ```
   You should see the variable gone (an empty line, or only the variables from git): self-heal reverted the edit. Now add the `ignoreDifferences` block for `/spec/replicas` (annotated above) under `spec` in `web.yaml`, apply it, and scale by hand:
   ```bash
   kubectl apply -f clusters/lab-k3s/argocd/apps/web.yaml
   kubectl -n web scale deploy/web --replicas=1
   sleep 20; kubectl -n web get deploy web
   ```
   This time it stays at `1/1`, and `argocd app get web` still says `Synced`, because replicas isn't compared any more. This is how you'd let an HPA own replicas. Remove the block, apply, and watch it go back to 3.

6. **Commit.**
   ```bash
   git add . && git commit -m "feat: automated sync with prune and self-heal"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml
  syncPolicy:
    automated:
      prune: true
      selfHeal: true
    syncOptions: [CreateNamespace=true]
  ignoreDifferences:
    - group: apps
      kind: Deployment
      jsonPointers: [/spec/replicas]
```
The `ignoreDifferences` block sits under `spec`, next to `syncPolicy`. Remove it again after the experiment, or a Deployment without an HPA will no longer self-heal its replica count.
:::

### Check yourself

:::details What's the difference between `selfHeal` and `prune`?
`selfHeal` reacts to changes in the cluster (someone edited or deleted a managed object) by syncing it back to git. `prune` reacts to things removed from git by deleting them from the cluster.
:::

:::details Why is `prune` off by default?
Deleting is irreversible. A mistaken `git rm` or a bad path could delete live workloads or PVCs with data. Leaving pruning off means removals wait for a human to confirm.
:::

:::details How long did Argo CD take to notice a commit, and what would make it immediate?
Up to about 3 minutes, its default polling interval, or at once if you force a refresh:

```bash
argocd app get web --refresh
```

A webhook from GitHub would make it immediate, but GitHub would need to reach your lab from the internet.
:::

:::details Why did the manual `set env` vanish, but a manual `scale` stayed once `ignoreDifferences` was set?
Self-heal reverts any compared field that differs from git. The environment variable is compared; `/spec/replicas` was excluded from comparison, so changing it isn't drift as far as Argo CD is concerned.
:::

Docs: auto argosync argodiff

## Day 4: Helm and Kustomize apps, health and projects
Goal: Manage a Helm chart with values from your repo and a second Kustomize app, and restrict what Applications may do with an AppProject.

:::note
**Outside reading needed today: none.** The one value you have to look up, the current podinfo chart version, comes from `helm search` in step 1.
:::

### Learn (20 min)

#### The problem: not everything is a plain folder of YAML
`web` is a Kustomize overlay. `podinfo` (week 2) is a Helm chart from someone else's chart repository, with your settings in `apps/podinfo/values.yaml`. Argo CD has to handle both, and you'd like to be sure that one Application can't, by accident or malice, deploy into `kube-system` or create cluster-wide objects.

#### Render, then compare
Argo CD always does the same two steps, whatever the source:
1. **Render**: the repo-server turns the source into plain YAML. A folder with a `kustomization.yaml` is run through Kustomize; a Helm chart is run through `helm template`; a plain folder is read as is.
2. **Compare and sync**: the application controller compares that YAML with the live cluster, exactly as for `web`.

The source type only changes step 1. That has one surprise for Helm: because Argo CD uses `helm template` and then applies the result itself, **there is no Helm release in the cluster**. `helm list` shows nothing; Argo CD's history is the release history.

#### Two sources: the chart from there, the values from here
The chart lives in the podinfo chart repository; your values live in your git repo. An Application can have several **`sources`**. Give your git repo a `ref` name, and the chart source can read files from it using `$name/path`:

```yaml clusters/lab-k3s/argocd/apps/podinfo.yaml, annotated (part)
spec:
  project: lab-apps
  sources:                                   # plural: a list
    - repoURL: https://stefanprodan.github.io/podinfo   # a Helm chart repository
      chart: podinfo                         # chart name (instead of "path")
      targetRevision: 6.x.y                  # for charts: the chart VERSION, pinned
      helm:
        valueFiles:
          - $values/apps/podinfo/values.yaml # "$values" = the source below with ref: values
    - repoURL: git@github.com:YOUR-USER/k8s-lab.git
      targetRevision: main
      ref: values                            # name this source; it renders nothing by itself
```

#### Health: is it working?
Argo CD knows how to judge the health of built-in kinds. A Deployment is `Progressing` while a rollout runs and `Healthy` when all replicas are updated and available; `Degraded` if the rollout has failed past its deadline. A Service is Healthy once it exists (a LoadBalancer one once it has an address). An Application's health is the worst health of its objects.

Inside one sync, Argo CD applies objects in a sensible order (Namespaces before the things in them, and so on). You can add your own order with **sync waves**: an annotation `argocd.argoproj.io/sync-wave: "-1"` on an object puts it in an earlier wave; each wave must be healthy before the next is applied. You'll need this next week for KubeVirt.

#### AppProjects: a fence around Applications
The `default` project allows everything: any repo, any cluster, any namespace, any kind. An **AppProject** is a fence. It can restrict:
- `sourceRepos`: which repos and chart repos Applications in it may use;
- `destinations`: which clusters and namespaces they may deploy into;
- `clusterResourceWhitelist`: which **cluster-scoped** kinds (Namespaces, ClusterRoles, CRDs...) they may create. If you list nothing, none are allowed;
- `namespaceResourceBlacklist` / `Whitelist`: which namespaced kinds.

Think of it as a building permit: "you may build on plots `web`, `shop` and `demo`, using materials from these two suppliers, and you may put up a fence (Namespace) but not a tower (ClusterRole)". An Application that breaks the permit isn't synced, and the error says which rule it broke.

```yaml clusters/lab-k3s/argocd/projects/lab-apps.yaml, annotated (part)
apiVersion: argoproj.io/v1alpha1
kind: AppProject
metadata:
  name: lab-apps
  namespace: argocd
spec:
  sourceRepos:                       # only these sources
    - git@github.com:YOUR-USER/k8s-lab.git
    - https://stefanprodan.github.io/podinfo
  destinations:                      # only these cluster + namespace pairs
    - {server: https://kubernetes.default.svc, namespace: web}
  clusterResourceWhitelist:          # the only cluster-scoped kind allowed
    - {group: "", kind: Namespace}   # needed for CreateNamespace=true; "" = the core API group
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| Render | Turn a source (Kustomize, Helm, plain) into final YAML |
| Multi-source Application | An Application with a `sources` list; one can supply files to another with `ref` |
| `$values` | The path prefix for files in the source with `ref: values` |
| Health status | Whether the objects work: Healthy, Progressing, Degraded, Missing |
| Sync wave | An annotation that orders objects within a sync, lowest first |
| AppProject | A fence: allowed sources, destinations and kinds for its Applications |

### Do
1. **Hand podinfo over to Argo CD.** Remove the Helm release you installed by hand in week 2, and find the chart version to pin:
   ```bash
   helm -n demo uninstall demo
   helm repo update podinfo && helm search repo podinfo/podinfo --versions | head -3
   ```
   You should see `release "demo" uninstalled`, then the newest chart versions, for example `podinfo/podinfo  6.x.y  6.x.y  Podinfo Helm chart for Kubernetes`. Use the top `CHART VERSION` in `targetRevision`. Write `clusters/lab-k3s/argocd/apps/podinfo.yaml` from the annotated part above plus the destination (`namespace: demo`) and the same `syncPolicy` as `web`; the full file is in the reference solution.

2. **Write `shop.yaml`** for `apps/shop/overlays/lab-k3s` into namespace `shop`, with the same sync policy as `web`. It's `web.yaml` with three words changed. The week 3 overlay sets no namespace, so the copy you applied by hand then went into whatever namespace your context pointed at, usually `default`. Remove it, so the only `shop` is the one Argo CD creates in `shop`:
   ```bash
   kubectl get deploy -A | grep shop
   kubectl -n default delete deploy shop --ignore-not-found   # use the namespace the first command showed
   ```

3. **Write the AppProject `lab-apps`** in `clusters/lab-k3s/argocd/projects/lab-apps.yaml`: your repo and the podinfo chart repo as sources; the local cluster with namespaces `web`, `shop` and `demo`; only Namespaces as cluster-scoped kinds. Then change `project: default` to `project: lab-apps` in all three Applications.

4. **Apply and check.**
   ```bash
   kubectl apply -f clusters/lab-k3s/argocd/projects/ -f clusters/lab-k3s/argocd/apps/
   argocd app list
   argocd app get podinfo
   helm -n demo list
   kubectl -n demo get pods
   ```
   You should see something like:
   ```text Expected output, roughly
   NAME            CLUSTER                         NAMESPACE  PROJECT   STATUS  HEALTH   SYNCPOLICY  ...
   argocd/podinfo  https://kubernetes.default.svc  demo       lab-apps  Synced  Healthy  Auto-Prune
   argocd/shop     https://kubernetes.default.svc  shop       lab-apps  Synced  Healthy  Auto-Prune
   argocd/web      https://kubernetes.default.svc  web        lab-apps  Synced  Healthy  Auto-Prune
   ```
   then an **empty** `helm list` (just the header), and podinfo pods `Running`. That's Argo CD's "render with Helm, apply itself" in action. If `podinfo` shows a `ComparisonError` about `$values`, the second source's `ref` name doesn't match the `$` prefix. If the app is `Progressing` for a while, that's the Deployment rolling out; give it a minute.

   Compare the rendering yourself. This shows the YAML Argo CD applies, which matches what `helm template` produced in week 2:
   ```bash
   argocd app manifests podinfo | grep -A2 'kind: Deployment'
   ```

5. **Break it on purpose: deploy outside the fence.** Change `shop.yaml`'s destination namespace to `kube-system` and apply:
   ```bash
   kubectl apply -f clusters/lab-k3s/argocd/apps/shop.yaml
   argocd app get shop
   ```
   You should see a condition like `InvalidSpecError: application destination server 'https://kubernetes.default.svc' and namespace 'kube-system' do not match any of the allowed destinations in project 'lab-apps'`. Nothing was deployed there. Put `shop` back and apply.

   Then break health instead of sync: in the shop overlay on your branch, change the Deployment image to a tag that doesn't exist, push it through a pull request, and watch `argocd app get shop` go `Synced` but `Progressing`, then `Degraded` once the Deployment's progress deadline passes (`shop` sets `progressDeadlineSeconds: 60` from week 3, so about a minute; the default is 10 minutes). Revert it with another pull request. Synced and Healthy really are two different questions.

6. **Commit.**
   ```bash
   git add clusters/lab-k3s/argocd && git commit -m "feat: podinfo and shop under argo, lab-apps project"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml clusters/lab-k3s/argocd/apps/podinfo.yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: podinfo
  namespace: argocd
spec:
  project: lab-apps
  sources:
    - repoURL: https://stefanprodan.github.io/podinfo
      chart: podinfo
      targetRevision: 6.x.y          # the version helm search showed you
      helm:
        valueFiles:
          - $values/apps/podinfo/values.yaml
    - repoURL: git@github.com:YOUR-USER/k8s-lab.git
      targetRevision: main
      ref: values
  destination:
    server: https://kubernetes.default.svc
    namespace: demo
  syncPolicy:
    automated: {prune: true, selfHeal: true}
    syncOptions: [CreateNamespace=true]
```
```yaml clusters/lab-k3s/argocd/projects/lab-apps.yaml
apiVersion: argoproj.io/v1alpha1
kind: AppProject
metadata:
  name: lab-apps
  namespace: argocd
spec:
  description: Lab applications on lab-k3s
  sourceRepos:
    - git@github.com:YOUR-USER/k8s-lab.git
    - https://stefanprodan.github.io/podinfo
  destinations:
    - server: https://kubernetes.default.svc
      namespace: web
    - server: https://kubernetes.default.svc
      namespace: shop
    - server: https://kubernetes.default.svc
      namespace: demo
  clusterResourceWhitelist:
    - group: ""
      kind: Namespace
```
:::

### Check yourself

:::details Why is there no Helm release after Argo CD deploys a chart?
Argo CD renders the chart with `helm template` and applies the resulting YAML itself. It never runs `helm install`, so Helm's release records are never created.
:::

:::details What does `$values` refer to in a multi-source Application?
The root of the source that has `ref: values`, here your `k8s-lab` repo at `main`. So `$values/apps/podinfo/values.yaml` is that file in your repo.
:::

:::details Which project setting stopped the deploy to `kube-system`?
`destinations`: it lists only `web`, `shop` and `demo` on the local cluster, so any other namespace is refused.
:::

:::details What's the difference between Sync status and Health status?
Sync says whether the live objects match git. Health says whether they're working. A bad image tag in git is Synced but Degraded.
:::

Docs: argohelm argoms argoproj

## Day 5: App of apps and ApplicationSets
Goal: Manage all Applications from one root Application, then generate Applications from the repo's folders with an ApplicationSet.

:::note
**Outside reading needed today: none.** Both patterns are explained and annotated on this page.
:::

### Learn (20 min)

#### The problem: the Applications themselves are hand-applied
You now have three Applications and a project, and every change to them has been a `kubectl apply -f` by hand. That's the same old problem one level up: git says one thing, and nothing makes the cluster follow. And bootstrapping a cluster means remembering to apply every one of those files.

The fix uses the fact that an **Application is just a Kubernetes object**, YAML in a folder like any other. So Argo CD can manage Applications too.

#### App of apps: a box of boxes
Make one **root** Application whose path is the folder containing your Application files. Syncing the root creates the child Applications; each child then syncs its own app. Like a removal company's master list: one sheet saying "these boxes", and each box has its own packing list.

```text App of apps
root  (path: clusters/lab-k3s/argocd)          ← the only thing you apply by hand
 ├─ AppProject lab-apps        (projects/lab-apps.yaml)
 ├─ Application web            (apps/web.yaml)     → Deployment, Service... in web
 ├─ Application shop           (apps/shop.yaml)    → ... in shop
 ├─ Application podinfo        (apps/podinfo.yaml) → ... in demo
 └─ Application db             (apps/db.yaml)      → ... in db   (added today, by commit)
```

After this, adding an app is a commit that adds a file to `apps/`. Removing one is a commit that deletes it, and with `prune` the root deletes that child Application.

```yaml clusters/lab-k3s/argocd/root.yaml, annotated
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: root
  namespace: argocd
spec:
  project: default                 # it creates Applications and AppProjects, so it needs a wide project
  source:
    repoURL: git@github.com:YOUR-USER/k8s-lab.git
    targetRevision: main
    path: clusters/lab-k3s/argocd
    directory:
      recurse: true                # include apps/ and projects/ subfolders
      exclude: '{install.yaml,root.yaml,VERSION}'   # not Argo CD's own install, not itself
  destination:
    server: https://kubernetes.default.svc
    namespace: argocd              # Applications and AppProjects live in argocd
  syncPolicy:
    automated: {prune: true, selfHeal: true}
```

Who manages the root? Nobody: you apply `root.yaml` once by hand. It's the one seed you plant; everything else grows from git.

#### What happens when an Application is deleted? The finalizer
Deleting an Application can mean two very different things: "stop managing this app" or "remove this app and everything it deployed". Kubernetes **finalizers** decide which. A finalizer is a note on an object saying "before you really delete me, let this controller clean up". If an Application carries the finalizer `resources-finalizer.argocd.argoproj.io`, deleting it makes Argo CD delete all its resources first (a **cascading** delete). Without it, the Application disappears and its workloads stay, unmanaged.

`argocd app delete` adds the finalizer for you (cascading is its default). `kubectl delete application` does whatever the object already says. Your Application files don't have it, so deleting one with `kubectl` leaves the workloads running. Know which you have before you delete anything.

#### ApplicationSets: a template plus a generator
App of apps is explicit: one hand-written file per app. An **ApplicationSet** writes the Applications for you from a **template** and a **generator**. The **git directory generator** looks at your repo and produces one set of values per matching folder; the template turns each set into an Application.

```yaml ApplicationSet, annotated
apiVersion: argoproj.io/v1alpha1
kind: ApplicationSet
metadata:
  name: lab-k3s-apps
  namespace: argocd
spec:
  goTemplate: true                       # use Go templates: {{ ... }}
  goTemplateOptions: ["missingkey=error"]   # fail loudly on a typo'd variable
  generators:
    - git:
        repoURL: git@github.com:YOUR-USER/k8s-lab.git
        revision: main
        directories:
          - path: apps/*/overlays/lab-k3s   # one result per matching folder
  template:                              # an Application, with blanks
    metadata:
      name: '{{index .path.segments 1}}' # apps/web/overlays/lab-k3s → segment 1 = "web"
    spec:
      project: lab-apps
      source:
        repoURL: git@github.com:YOUR-USER/k8s-lab.git
        targetRevision: main
        path: '{{.path.path}}'           # the whole matched folder path
      destination:
        server: https://kubernetes.default.svc
        namespace: '{{index .path.segments 1}}'
      syncPolicy:
        automated: {prune: true, selfHeal: true}
        syncOptions: [CreateNamespace=true]
```
`.path.segments` is the folder path split on `/`, counted from 0: `apps`=0, `web`=1, `overlays`=2, `lab-k3s`=3.

#### Which one?
- **App of apps**: explicit, each app can be different (podinfo's two sources don't fit a simple template), and easy to read.
- **ApplicationSet**: automatic. A new folder is a new app with no extra file; great when many apps look alike, or for "same app on every cluster".

The one rule: **one owner per Application**. If both the root and an ApplicationSet try to manage an Application called `web`, they fight forever. So you'll *preview* the ApplicationSet today without letting it create anything, then keep app of apps.

#### Words you just met

| Word | Plain meaning |
|---|---|
| App of apps | A root Application whose folder contains other Applications |
| Root Application | The one Application you apply by hand; everything else follows from git |
| Finalizer | A note that makes a controller clean up before an object is really deleted |
| Cascading delete | Deleting an Application also deletes its resources |
| ApplicationSet | Generates Applications from a template and a generator |
| Git directory generator | Produces one Application per folder matching a pattern |

### Do
1. **Write `clusters/lab-k3s/argocd/root.yaml`** from the annotated example. Check what it will pick up before applying anything:
   ```bash
   find clusters/lab-k3s/argocd -name '*.yaml' | sort
   ```
   You should see `install.yaml`, `root.yaml`, `apps/podinfo.yaml`, `apps/shop.yaml`, `apps/web.yaml` and `projects/lab-apps.yaml`. The root's `exclude` drops the first two. Commit and merge it through a pull request first, because the root reads from `main`:
   ```bash
   git add clusters/lab-k3s/argocd && git commit -m "feat: argo root application"
   git push && gh pr create --fill --base main && gh pr merge --merge
   ```

2. **Apply only the root and watch it adopt the children.**
   ```bash
   kubectl apply -f clusters/lab-k3s/argocd/root.yaml
   argocd app get root
   argocd app list
   ```
   You should see `root` `Synced`/`Healthy`, with its resource list showing one `AppProject` and three `Application` objects, all `Synced`. Nothing restarted: the children already existed with the same spec, so the root simply took ownership. In the UI, the `root` tile's tree shows the three Applications as its children.

3. **Add an app by commit.** The db app needs its Secret, created by hand as in week 6. If week 6's `db` is still running, the namespace and Secret already exist; check, and only run the two `create` commands if it says `NotFound`:
   ```bash
   kubectl -n db get secret db-secret
   kubectl create ns db
   kubectl -n db create secret generic db-secret --from-literal=POSTGRES_PASSWORD=change-me
   ```
   Then on your branch:
   - write `clusters/lab-k3s/argocd/apps/db.yaml`: like `shop.yaml`, but path `apps/db/overlays/lab-k3s` and namespace `db`;
   - add `db` to the `destinations` in `projects/lab-apps.yaml` (otherwise the fence refuses it, as you saw yesterday).

   Pull request, merge, and watch:
   ```bash
   argocd app get root --refresh
   argocd app list
   kubectl -n db get pods
   ```
   You should see a new `db` Application appear and sync, and the `db-0` pod Running (if week 6's copy was still there, Argo CD adopts it without a restart). You applied nothing by hand except, perhaps, the Secret.

4. **Preview an ApplicationSet, without letting it create anything.** Save the annotated ApplicationSet as `scratch/appset.yaml` at the repo root (outside the root's folder, so the root never applies it), then ask Argo CD what it would generate:
   ```bash
   mkdir -p scratch
   # save the ApplicationSet as scratch/appset.yaml, then:
   argocd appset generate scratch/appset.yaml -o yaml | grep -E '^  name:|path:|namespace:'
   ```
   You should see one Application per folder that matches `apps/*/overlays/lab-k3s`: `web`, `shop`, `db`, and any others you have, each with its path and namespace. If your CLI says `unknown command "generate"`, it's an older release; use this instead:
   ```bash
   argocd appset create --dry-run scratch/appset.yaml -o yaml
   ```
   Compare with your hand-written files: `podinfo` is missing (it has no overlay folder; it's a chart with two sources), which is exactly the kind of app that doesn't fit a template. Write in `notes/week-27.md` which approach you'll keep and why (the course keeps app of apps), and delete `scratch/`.

5. **Break it on purpose: delete a child Application by hand.** In one terminal watch the workloads:
   ```bash
   kubectl -n shop get pods -w
   ```
   In another terminal:
   ```bash
   kubectl -n argocd get application shop -o jsonpath='{.metadata.finalizers}{"\n"}'
   kubectl -n argocd delete application shop
   argocd app list
   ```
   You should see an empty line for the finalizers, then `application.argoproj.io "shop" deleted`, and within seconds `shop` back in the list (the root's self-heal recreated it from git). The pods in the watch never stopped: without the finalizer, the delete didn't cascade. Write in your notes what would have happened if the file had carried `resources-finalizer.argocd.argoproj.io` (the shop workloads deleted, then recreated by the new Application), and why that matters when you remove a file from `apps/` with prune on.

6. **Commit.**
   ```bash
   git add . && git commit -m "feat: argo app of apps root and db app"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml clusters/lab-k3s/argocd/root.yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: root
  namespace: argocd
spec:
  project: default
  source:
    repoURL: git@github.com:YOUR-USER/k8s-lab.git
    targetRevision: main
    path: clusters/lab-k3s/argocd
    directory:
      recurse: true
      exclude: '{install.yaml,root.yaml,VERSION}'
  destination:
    server: https://kubernetes.default.svc
    namespace: argocd
  syncPolicy:
    automated: {prune: true, selfHeal: true}
```
```yaml clusters/lab-k3s/argocd/apps/db.yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: db
  namespace: argocd
spec:
  project: lab-apps
  source:
    repoURL: git@github.com:YOUR-USER/k8s-lab.git
    targetRevision: main
    path: apps/db/overlays/lab-k3s
  destination:
    server: https://kubernetes.default.svc
    namespace: db
  syncPolicy:
    automated: {prune: true, selfHeal: true}
    syncOptions: [CreateNamespace=true]
```
The ApplicationSet is the annotated one in Learn.
:::

### Check yourself

:::details What does the root Application manage, and what manages the root?
The root manages the child Applications and the AppProject in `clusters/lab-k3s/argocd/`. Nothing manages the root: you apply it once by hand, as the bootstrap seed.
:::

:::details When would you pick an ApplicationSet over app of apps?
When many apps follow the same pattern (one per folder, one per cluster), so a new folder or cluster should become an app automatically. App of apps suits a handful of apps that differ, like podinfo with its two sources.
:::

:::details What decides whether deleting an Application also deletes its workloads?
The `resources-finalizer.argocd.argoproj.io` finalizer. With it, the delete cascades to every resource; without it, the resources stay. `argocd app delete` adds it by default; `kubectl delete` uses what's on the object.
:::

:::details Why must the root and an ApplicationSet never both manage `web`?
Each would keep rewriting the Application to its own version, so it would flip back and forth forever. One owner per object.
:::

Docs: boot appset argofinal

## Day 6 (weekend): Bootstrap lab-k3s apps from nothing
Goal: Delete the apps from lab-k3s and bring them all back with two commands, then write the bootstrap procedure. Allow about 3 hours.

:::note
**Outside reading needed today: none.** This is a test of the week's work. Each step reminds you of the idea it relies on, and worked answers are in the hidden boxes.
:::

### Learn (10 min)

#### The test of GitOps is a rebuild
Everything this week has been about one claim: "the repo describes the app layer of lab-k3s". The only honest test of a claim like that is to throw the app layer away and see whether git brings it back. If Argo CD plus one root Application recreates every app, the claim is true. Anything that doesn't come back was never really in git.

#### Bootstrap: the smallest manual set
**Bootstrap** is the short list of things you must do by hand before git can take over. The aim is to make it as short as possible and write it down exactly. For lab-k3s today it is:

```bash The bootstrap chain (outline; the exact commands are in the reference at the end of the day)
# 1. install Argo CD
kubectl apply -n argocd --server-side --force-conflicts -f clusters/lab-k3s/argocd/install.yaml
# 2. give it the repo key (a Secret: manual until week 29)
argocd repo add git@github.com:YOUR-USER/k8s-lab.git --ssh-private-key-path ~/.ssh/argocd-k8s-lab
# 3. create the app secrets (db-secret: manual until week 29)
kubectl -n db create secret generic db-secret --from-literal=POSTGRES_PASSWORD=change-me
# 4. plant the seed; root creates the AppProject and Applications, which create every app
kubectl apply -f clusters/lab-k3s/argocd/root.yaml
```

Steps 2 and 3 are the gap: Secrets can't go in git as plain text. Week 29 encrypts them so they can. For now they're listed and marked manual.

#### Deleting in the right order
Two things from this week decide what a delete does:
- The **root** recreates any child Application you delete (self-heal). So delete the root first, or the children come straight back.
- **Finalizers** decide whether deleting an Application deletes its workloads. Yours have none, so deleting an Application leaves its pods running. And if you delete Argo CD itself while an Application still has a finalizer, its deletion hangs, because the controller that would remove the finalizer is gone. Check before uninstalling.

#### `main` now deploys
Since Day 3, merging to `main` changes the cluster within minutes. That deserves a rule: at minimum, every change goes through a pull request, so there's a record and a chance to look before it lands. On GitHub you can enforce that with a branch protection rule (Settings, Branches) if you like.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Bootstrap | The minimal manual steps before git takes over |
| Seed | The one object you apply by hand (the root Application) |
| Rebuild time | How long from nothing to everything Synced and Healthy |

### Do
1. **Delete the app layer, keep Argo CD, and time the recovery.**
   ```bash
   kubectl -n argocd get applications -o jsonpath='{range .items[*]}{.metadata.name}: {.metadata.finalizers}{"\n"}{end}'
   kubectl -n argocd delete application root
   kubectl -n argocd delete applications --all
   kubectl delete namespace web shop demo db
   kubectl get ns
   ```
   The first command should print each Application with an empty finalizer list; if any has one, decide whether you want its workloads deleted (that's what will happen). After the deletes, `get ns` no longer lists the four app namespaces (they may show `Terminating` for a few seconds). Now recreate the db Secret (the namespace is gone, so it went too) and plant the seed, timing it:
   ```bash
   kubectl create namespace db
   kubectl -n db create secret generic db-secret --from-literal=POSTGRES_PASSWORD=change-me   # the same key and value as before
   date +%T && kubectl apply -f clusters/lab-k3s/argocd/root.yaml
   kubectl -n argocd get applications -w
   ```
   The watch shows each Application with its `SYNC STATUS` and `HEALTH STATUS` columns, updating as they change. You should see `root` appear, then `web`, `shop`, `podinfo` and `db`, moving from `OutOfSync`/`Missing` through `Progressing` to `Synced`/`Healthy`, usually within a few minutes. When the last one is `Healthy`, press `Ctrl+C` and run `date +%T` again. Write the time in `notes/week-27.md`.

2. **Go further: rebuild Argo CD itself.** Uninstall it, then reinstall from the repo:
   ```bash
   kubectl -n argocd get applications -o jsonpath='{range .items[*]}{.metadata.name}: {.metadata.finalizers}{"\n"}{end}'
   kubectl delete -n argocd -f clusters/lab-k3s/argocd/install.yaml
   kubectl delete namespace argocd
   kubectl get pods -A | grep -E 'web|shop|demo|db' | head
   ```
   You should see the Argo CD objects deleted (this removes its CRDs, and with them every Application object), and then your app pods **still running**: removing the thermostat doesn't turn off the heating. Now follow your own bootstrap list from Learn: install, log in (the admin password is new, so read it, log in and change it again), add the repo with the same deploy key, and apply the root:
   ```bash
   kubectl create namespace argocd
   kubectl apply -n argocd --server-side --force-conflicts -f clusters/lab-k3s/argocd/install.yaml
   kubectl -n argocd rollout status deploy/argocd-server
   argocd admin initial-password -n argocd
   argocd login --port-forward --insecure --username admin
   argocd account update-password
   kubectl -n argocd delete secret argocd-initial-admin-secret
   argocd repo add git@github.com:$(gh api user -q .login)/k8s-lab.git --ssh-private-key-path ~/.ssh/argocd-k8s-lab
   kubectl apply -f clusters/lab-k3s/argocd/root.yaml
   ```
   Every Application returns and adopts the running workloads without restarting them.

   If the namespace delete hangs in `Terminating`, an Application still had a finalizer that nothing can now remove. List them, then remove each finalizer (put the Application's name in place of `NAME`):
   ```bash
   kubectl -n argocd get applications
   kubectl -n argocd patch application NAME --type=merge -p '{"metadata":{"finalizers":null}}'
   ```

3. **Write the procedure** in `notes/week-27.md`: each command in order, with the manual steps clearly marked (repo key, `db-secret`, the admin password). A good test: could someone else follow it without asking you anything?

4. **Decide on your rule for `main`** now that it deploys: at minimum, everything through a pull request. Write it in the repo's `README.md` in a short "How changes reach the cluster" section.

5. **Break it on purpose: lose the repo key.**
   ```bash
   kubectl -n argocd delete secret -l argocd.argoproj.io/secret-type=repository
   argocd app get web --refresh | grep -i -A2 condition
   ```
   You should see a `ComparisonError` mentioning `repository not accessible` or `authentication required` / `ssh: handshake failed`. The apps keep running as they are; Argo CD just can't compare any more. Recreate the key and watch them recover:
   ```bash
   argocd repo add git@github.com:$(gh api user -q .login)/k8s-lab.git --ssh-private-key-path ~/.ssh/argocd-k8s-lab
   argocd app get web --refresh | head -8
   ```
   After a refresh, `Synced` again. What it teaches: the repo key is part of the bootstrap, and losing it freezes GitOps without breaking anything running.

6. **Commit, push, open a pull request and merge.** Argo CD will sync whatever merges.
   ```bash
   git add . && git commit -m "notes: week 27 argo cd" && git push -u origin phase-07/week-27-argocd
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Stuck? Reference bootstrap procedure
```bash
kubectl create namespace argocd
kubectl apply -n argocd --server-side --force-conflicts -f clusters/lab-k3s/argocd/install.yaml
kubectl -n argocd rollout status deploy/argocd-server
argocd admin initial-password -n argocd
argocd login --port-forward --insecure --username admin
argocd account update-password
kubectl -n argocd delete secret argocd-initial-admin-secret
# manual until week 29: repo credential and db-secret
argocd repo add git@github.com:<you>/k8s-lab.git --ssh-private-key-path ~/.ssh/argocd-k8s-lab
kubectl create namespace db
kubectl -n db create secret generic db-secret --from-literal=POSTGRES_PASSWORD=change-me
kubectl apply -f clusters/lab-k3s/argocd/root.yaml
argocd app list
```
Mark the repo credential and `db-secret` lines as manual in `notes/week-27.md`; week 29 removes them.
:::

### Check yourself

:::details How long did the full rebuild of the app layer take?
Your own number. Typically a few minutes, mostly image pulls and the db app becoming ready. The Argo CD reinstall adds a few more.
:::

:::details Which steps were still manual, and why?
Installing Argo CD and applying the root (the seed: something has to start the chain), adding the repo key and creating `db-secret` (Secrets can't go in git unencrypted until week 29), and the admin password.
:::

:::details What happens on lab-k3s now when a pull request merges?
Within about 3 minutes Argo CD sees the new commit on `main`, renders each affected Application, and syncs the difference, including pruning removed objects. The root does the same for changes to the Application files themselves.
:::

:::details Why did the apps keep running when you uninstalled Argo CD?
Argo CD only applies objects; it doesn't run them. Deleting it removed the Application objects (no finalizers, so no cascade), but the Deployments and pods are ordinary objects that Kubernetes keeps running.
:::

Docs: argo boot ogo

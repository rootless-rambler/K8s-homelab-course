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
GitOps means the repo is the source of truth and an agent in the cluster pulls from it and keeps the cluster matching. From this week, changes to apps on lab-k3s go through git, not `kubectl apply`. Argo CD resources use `argoproj.io/v1alpha1`; that's the current API version, not a sign of instability.

### What you'll have by Sunday
- Argo CD installed from `clusters/lab-k3s/argocd/`, with the CLI on the host and the admin password changed.
- Applications for `web`, `shop` and `podinfo` with automated sync, self-heal and prune.
- A root Application (app of apps) and an ApplicationSet experiment, with a bootstrap procedure in `notes/week-27.md`.

## Day 1: GitOps and installing Argo CD
Goal: Understand the GitOps principles and Argo CD's parts, and install a pinned version with the CLI.

### Learn (30 min)
- The OpenGitOps principles: the desired state is declarative; it's versioned and immutable (git); it's pulled automatically by an agent; and it's continuously reconciled. Pull matters: the cluster fetches from git, so CI never needs cluster credentials.
- Argo CD's parts: the `repo-server` clones repos and renders manifests (plain YAML, Kustomize, Helm); the `application-controller` compares the rendered state with the live cluster and syncs; the `server` is the API and web UI; the `applicationset-controller` generates Applications from templates; Redis caches; Dex handles SSO if you use it.
- An `Application` says: this repo, at this revision, at this path, goes to this cluster and namespace. Its sync status is `Synced` or `OutOfSync`; its health is `Healthy`, `Progressing`, `Degraded` and so on.
- The docs install with `kubectl apply --server-side --force-conflicts`, because some CRDs are too big for client-side apply, and they recommend a pinned version rather than the `stable` branch for anything you care about.

- **How to learn this:**
  - Anchor: GitOps means git is the only input and an agent inside the cluster is the only writer. Hold that picture and every Argo CD part has one job.
  - Inspect or break: Run `kubectl -n argocd get pods` and name which component each pod is; `argocd version` should show client and server on the same release.
  - Recall: Without notes, list the four OpenGitOps principles and the Argo CD components (repo-server, application-controller, server, applicationset-controller, Redis).
  - Log: Any version, flag or apply error (for example the client-side annotation size error) goes in `notes/mistakes.md` with the fix.
  - Next: Day 2 gives the repo-server something to clone and the application-controller something to compare.
- **Tutorial (optional):** [Getting Started](https://argo-cd.readthedocs.io/en/stable/getting_started/). Go to: "3. Access Argo CD" and "4. Log in Using The CLI". Why: it shows the three ways to reach the API server and where the initial admin password lives (the `argocd-initial-admin-secret`), which the day's pinned install skips over. About 15 min.

### Do
1. Start the branch and pin the install manifest for the current release (check the releases page for the version):
   ```bash
   kubectl config use-context lab-k3s
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-07/week-27-argocd
   ARGO_VERSION=v3.6.7        # replace with the current release
   mkdir -p clusters/lab-k3s/argocd && cd clusters/lab-k3s/argocd
   curl -L -o install.yaml https://raw.githubusercontent.com/argoproj/argo-cd/${ARGO_VERSION}/manifests/install.yaml
   echo $ARGO_VERSION > VERSION
   ```
2. Install and wait:
   ```bash
   kubectl create namespace argocd
   kubectl apply -n argocd --server-side --force-conflicts -f install.yaml
   kubectl -n argocd rollout status deploy/argocd-server
   kubectl -n argocd get pods
   ```
3. Install the CLI at the same version and log in through a port-forward:
   ```bash
   curl -L -o /tmp/argocd https://github.com/argoproj/argo-cd/releases/download/${ARGO_VERSION}/argocd-linux-amd64
   install -m 0755 /tmp/argocd ~/.local/bin/argocd && argocd version --client
   echo "export ARGOCD_OPTS='--port-forward-namespace argocd'" >> ~/.bashrc && source ~/.bashrc
   argocd admin initial-password -n argocd
   argocd login --port-forward --insecure --username admin
   argocd account update-password
   kubectl -n argocd delete secret argocd-initial-admin-secret
   ```
4. Open the UI: `kubectl -n argocd port-forward svc/argocd-server 8080:443` and browse to `https://localhost:8080` (accept the self-signed certificate).
5. See why the docs insist on server-side apply, without changing anything: `kubectl apply --dry-run=server -n argocd -f install.yaml 2>&1 | grep -i 'too long' | head -3`. Client-side apply would store the whole CRD in an annotation, which is over the size limit.
6. Break it on purpose: scale the API server away with `kubectl -n argocd scale deploy argocd-server --replicas=0`, then run `argocd app list` and read the connection error. Scale it back to 1 and wait for `rollout status`.
7. Commit: `git add . && git commit -m "feat: argo cd pinned install"`.

:::details Stuck? What a good install looks like
`kubectl -n argocd get pods` shows the application controller, applicationset controller, repo-server, server, Redis, notifications and Dex pods Running (newer releases may add components). `argocd version` prints the same release for client and server. If `argocd login --port-forward` fails, check `kubectl -n argocd get pods` first, then that `ARGOCD_OPTS` is exported in this shell.
:::

### Check yourself
- What are the four OpenGitOps principles, and which one does a CI pipeline running `kubectl apply` break?
- Which Argo CD component renders your Kustomize overlays?
- Why pin the install manifest to a version?

Docs: ogo argo argoarch

## Day 2: Connect the repo and sync a first Application
Goal: Give Argo CD read-only access to k8s-lab with a deploy key, create an Application for the web app, and sync a change from git.

### Learn (20 min)
- Argo CD needs to read your repo. For a private GitHub repo, a deploy key is an SSH key that grants access to one repo only; make it read-only. Argo CD stores repository credentials as Secrets labelled `argocd.argoproj.io/secret-type: repository`.
- An Application with no automated sync policy only reports drift: you sync with the UI or `argocd app sync`. That's a safe way to start.
- `argocd app diff` shows what a sync would change. A sync applies the rendered manifests, and the result is recorded with the commit it came from.
- `https://kubernetes.default.svc` is the destination for the cluster Argo CD runs in.

- **How to learn this:**
  - Anchor: An `Application` is only a pointer: this repo, this revision and path, to this cluster and namespace.
  - Inspect or break: Use `argocd app get web`, `argocd app diff web` and `argocd app manifests web` before and after a push; make the diff non-empty on purpose, then sync.
  - Recall: Write the five fields that make up `spec.source` and `spec.destination` from memory, then compare with your manifest.
  - Log: every repository-access or sync error and the one-line cause in `notes/mistakes.md`.
  - Next: Day 3 removes the manual `argocd app sync` so git alone drives the cluster.
- **Tutorial (optional):** [Declarative Setup](https://argo-cd.readthedocs.io/en/stable/operator-manual/declarative-setup/). Go to: the "Repositories" section, then "SSH repositories". Why: it shows the repository Secret that `argocd repo add` creates for you, so you can see how a deploy key is stored. About 10 min.

### Do
1. Create a deploy key and add it to the repo, read-only:
   ```bash
   ssh-keygen -t ed25519 -N '' -C argocd-lab-k3s -f ~/.ssh/argocd-k8s-lab
   gh repo deploy-key add ~/.ssh/argocd-k8s-lab.pub --title argocd-lab-k3s
   argocd repo add git@github.com:$(gh api user -q .login)/k8s-lab.git --ssh-private-key-path ~/.ssh/argocd-k8s-lab
   argocd repo list
   ```
   The private key now lives in a Secret in `argocd`. Don't commit it; week 29 handles secrets in git.
2. Remove what you applied by hand in week 2, so Argo CD starts clean: `kubectl delete -k apps/web/overlays/lab-k3s`.
3. Write `clusters/lab-k3s/argocd/apps/web.yaml`: an Application `web` in `argocd`, project `default`, source your repo, `targetRevision: main`, path `apps/web/overlays/lab-k3s`, destination the local cluster, namespace `web`, with sync option `CreateNamespace=true` and no automated policy. Apply it and sync:
   ```bash
   kubectl apply -f clusters/lab-k3s/argocd/apps/web.yaml
   argocd app get web
   argocd app diff web
   argocd app sync web && argocd app wait web --health
   kubectl -n web get deploy,pods
   ```
4. Change the repo: set replicas to 3 in the overlay, commit and push to main (this is the only time you push straight to main this week, to see the flow), then refresh and sync:
   ```bash
   git switch main && git pull
   # edit apps/web/overlays/lab-k3s/kustomization.yaml: replicas 3
   git commit -am "feat: web 3 replicas" && git push
   argocd app get web --refresh        # OutOfSync
   argocd app sync web && kubectl -n web get deploy
   git switch phase-07/week-27-argocd && git merge main
   ```
5. Break it on purpose: change the Application's path to `apps/web/overlay/lab-k3s` (missing s). Read the `ComparisonError` in `argocd app get web` and the UI. Fix it.
6. Commit: `git add . && git commit -m "feat: argo application for web"`.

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
- Why use a read-only deploy key rather than your own SSH key?
- What did `argocd app diff` show before the replica change was synced?
- Where does Argo CD record which commit is deployed?

Docs: argo argorepo argoapp

## Day 3: Automated sync, self-heal and prune
Goal: Let Argo CD apply changes by itself, undo manual changes, and delete what's removed from git.

### Learn (20 min)
- `syncPolicy.automated` makes Argo CD sync whenever the rendered state differs from the live state. It polls the repo every few minutes by default; a webhook from GitHub makes it immediate but needs inbound access, which a lab doesn't have.
- `selfHeal: true` also syncs when the live cluster changes (someone runs `kubectl scale` or deletes a Deployment), so manual changes are reverted. Without it, manual drift shows as OutOfSync but stays.
- `prune: true` deletes resources that were removed from git. It's off by default, because deleting is the risky direction.
- From now on, the workflow for lab-k3s apps is: branch, change, pull request, merge to main, Argo CD syncs. The pull request is your review and your audit log.

- **How to learn this:**
  - Anchor: Two switches, two directions of drift: `selfHeal` pulls the live cluster back to git, `prune` removes what git no longer lists.
  - Inspect or break: Run `kubectl scale` and `kubectl delete` on a managed Deployment, then read `argocd app history web` and `argocd app diff web`. Predict the outcome before you press Enter.
  - Recall: Explain, without notes, what each switch does and why `prune` is off by default.
  - Log: Note each time the cluster did something you did not predict, and what you had misunderstood.
  - Next: Day 4 gives Argo CD Helm and Kustomize sources to render, using the same sync machinery.
- **Tutorial (optional):** [Automated Sync Policy](https://argo-cd.readthedocs.io/en/stable/user-guide/auto_sync/). Go to: "Automatic Pruning" and "Automatic Self-Healing". Why: it spells out the exact conditions under which prune and self-heal act, and the caveats the day's lab does not hit. About 10 min.

### Do
1. Turn on automation in `web.yaml` with `prune: true` and `selfHeal: true`, commit, push, merge to main (pull request), and apply the Application change once by hand (the Application itself isn't managed yet; Day 5 fixes that).
2. Drift by hand and watch it come back:
   ```bash
   kubectl -n web scale deploy/web --replicas=1 && kubectl -n web get deploy -w
   kubectl -n web delete deploy web && kubectl -n web get deploy -w
   argocd app history web
   ```
3. Prune: add a ConfigMap to the overlay through a pull request, watch it appear, then remove it in another pull request and watch it disappear. Then try the same with `prune: false` and see the ConfigMap left behind and marked for pruning in the UI.
4. Use the UI to look at the resource tree, the live manifest, the diff and the events for one resource.
5. Break it on purpose: edit the Deployment in the cluster to add an environment variable with `kubectl edit`. Self-heal removes it within seconds. Then add `ignoreDifferences` to the Application for the Deployment's `/spec/replicas` and see that manual replica changes now stay (this is how you let an HPA own replicas). Remove it again.
6. Commit: `git add . && git commit -m "feat: automated sync with prune and self-heal"`.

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
The `ignoreDifferences` block sits under `spec`, next to `syncPolicy`. Remove it again after the experiment, or an HPA-less Deployment will no longer self-heal its replica count.
:::

### Check yourself
- What's the difference between `selfHeal` and `prune`?
- Why is `prune` off by default?
- How long did Argo CD take to notice a commit, and what would make it immediate?

Docs: auto argosync argodiff

## Day 4: Helm and Kustomize apps, health and projects
Goal: Manage a Helm chart with values from your repo and a second Kustomize app, and restrict what Applications may do with an AppProject.

### Learn (20 min)
- Argo CD renders Helm charts itself (it runs `helm template`; there's no Helm release in the cluster). With multiple `sources`, one source can be the chart repository and another your git repo, referenced with `ref` so the chart reads values from `$values/apps/podinfo/values.yaml`.
- Health checks know the built-in kinds: a Deployment is `Progressing` until its rollout finishes. Sync waves (`argocd.argoproj.io/sync-wave` annotations) order resources within a sync.
- An `AppProject` limits which repos an Application can use, which clusters and namespaces it can deploy to, and which kinds it can create. The `default` project allows everything.

- **How to learn this:**
  - Anchor: Argo CD renders the source first (Helm, Kustomize or plain YAML) and compares the result with the live cluster. The source type only changes the render step.
  - Inspect or break: Compare `argocd app manifests podinfo` with `helm template` and `kubectl kustomize` output; read the Sync and Health columns in `argocd app list` and break a Service selector to see Health change.
  - Recall: Say the difference between Sync status and Health status, and what an AppProject restricts, without notes.
  - Log: Record any rendering or project-permission error (`not permitted in project`) and the field that fixed it.
  - Next: Day 5 stops you applying Application manifests by hand: Applications become files in git too.
- **Tutorial (optional):** [Projects](https://argo-cd.readthedocs.io/en/stable/user-guide/projects/). Go to: "The Default Project" and "Creating Projects". Why: it lists every restriction an `AppProject` can carry (source repos, destinations, resource allow and deny lists), beyond the ones you set in the lab. About 10 min.

### Do
1. Remove the Helm release you installed by hand in week 2 (`helm -n demo uninstall demo`), then write `clusters/lab-k3s/argocd/apps/podinfo.yaml` with two sources: the podinfo chart from `https://stefanprodan.github.io/podinfo` at a pinned chart version, with `valueFiles: [$values/apps/podinfo/values.yaml]`, and your repo with `ref: values`. Destination namespace `demo`.
2. Write `shop.yaml` for `apps/shop/overlays/lab-k3s` into namespace `shop`, with the same sync policy as `web`.
3. Write an AppProject `lab-apps` that allows only your repo and the podinfo chart repo as sources, only the local cluster with namespaces `web`, `shop` and `demo` as destinations, and denies cluster-scoped resources except Namespaces. Move the three Applications into it.
4. Apply them and check:
   ```bash
   kubectl apply -f clusters/lab-k3s/argocd/projects/ -f clusters/lab-k3s/argocd/apps/
   argocd app list
   argocd app get podinfo
   helm -n demo list        # empty: Argo CD doesn't create Helm releases
   ```
5. Break it on purpose: change `shop.yaml`'s destination namespace to `kube-system`. Read the error the project gives. Put it back.
6. Commit: `git add . && git commit -m "feat: podinfo and shop under argo, lab-apps project"`.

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
      targetRevision: 6.17.0         # pin the chart version you tested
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
- Why is there no Helm release after Argo CD deploys a chart?
- What does `$values` refer to in a multi-source Application?
- Which project setting stopped the deploy to `kube-system`?

Docs: argohelm argoms argoproj

## Day 5: App of apps and ApplicationSets
Goal: Manage all Applications from one root Application, then generate Applications from the repo's folders with an ApplicationSet.

### Learn (20 min)
- App of apps: a root Application points at a folder that contains Application manifests. Syncing the root creates the children, so one `kubectl apply` bootstraps everything, and adding an app is a commit to that folder.
- An `ApplicationSet` generates Applications from a template and a generator. The git directory generator creates one Application per matching folder, for example `apps/*/overlays/lab-k3s`; the list and cluster generators cover other cases.
- Both solve "too many hand-written Applications". App of apps is explicit (one file per app); ApplicationSets are automatic (a new folder is a new app). Use one approach per set of apps to avoid two owners.

- **How to learn this:**
  - Anchor: An Application is just a manifest, so Argo CD can manage Applications. The root app lists children; an ApplicationSet generates children from a template and a generator.
  - Inspect or break: Run `argocd app list` and `kubectl -n argocd get applicationsets`. Delete one child Application and watch the parent recreate it; add a folder and watch the generator add an app.
  - Recall: Sketch a root Application and a git directory generator ApplicationSet from memory.
  - Log: any sync-order or generator-template mistakes, with the symptom you saw first.
  - Next: Day 6 tests the whole structure by deleting it and rebuilding from one `kubectl apply`.
- **Tutorial (optional):** [Cluster Bootstrapping](https://argo-cd.readthedocs.io/en/stable/operator-manual/cluster-bootstrapping/). Go to: "App Of Apps Pattern (Alternative)" and "Cascading deletion". Why: it explains why the project now recommends ApplicationSets over app of apps, and what deleting a root Application does to its children. About 10 min.

### Do
1. Write `clusters/lab-k3s/argocd/root.yaml`: an Application `root` in project `default` pointing at `clusters/lab-k3s/argocd/apps` (and a second for `projects`, or include projects in the same folder), with automated sync and prune.
2. Apply only the root, and see the children adopted:
   ```bash
   kubectl apply -f clusters/lab-k3s/argocd/root.yaml
   argocd app get root
   argocd app list
   ```
3. Add an app by commit: write `apps.yaml` for `apps/db/overlays/lab-k3s` (namespace `db`; create `db-secret` by hand first, as in week 6), push through a pull request, and watch the root create it.
4. Try an ApplicationSet in a scratch folder: a git directory generator over `apps/*/overlays/lab-k3s` that names each Application after the folder (`{{index .path.segments 1}}` with `goTemplate: true`). Apply it with `--dry-run=server`, or for a test, delete the root first so there's only one owner. Compare the generated Applications with your hand-written ones, then choose which approach you'll use and remove the other.
5. Break it on purpose: delete a child Application by hand (`kubectl -n argocd delete application shop`). The root recreates it. Then check what happened to the `shop` workloads in between, and look up the `resources-finalizer.argocd.argoproj.io` finalizer to understand when deleting an Application deletes its resources.
6. Commit: `git add . && git commit -m "feat: argo app of apps root"`.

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
```yaml ApplicationSet experiment
apiVersion: argoproj.io/v1alpha1
kind: ApplicationSet
metadata:
  name: lab-k3s-apps
  namespace: argocd
spec:
  goTemplate: true
  goTemplateOptions: ["missingkey=error"]
  generators:
    - git:
        repoURL: git@github.com:YOUR-USER/k8s-lab.git
        revision: main
        directories:
          - path: apps/*/overlays/lab-k3s
  template:
    metadata:
      name: '{{index .path.segments 1}}'
    spec:
      project: lab-apps
      source:
        repoURL: git@github.com:YOUR-USER/k8s-lab.git
        targetRevision: main
        path: '{{.path.path}}'
      destination:
        server: https://kubernetes.default.svc
        namespace: '{{index .path.segments 1}}'
      syncPolicy:
        automated: {prune: true, selfHeal: true}
        syncOptions: [CreateNamespace=true]
```
:::

### Check yourself
- What does the root Application manage, and what manages the root?
- When would you pick an ApplicationSet over app of apps?
- What decides whether deleting an Application also deletes its workloads?

Docs: boot appset argofinal

## Day 6 (weekend): Bootstrap lab-k3s apps from nothing
Goal: Delete the apps from lab-k3s and bring them all back with two commands, then write the bootstrap procedure. Allow about 3 hours.

### Learn (10 min)
- The test of GitOps is a rebuild. If Argo CD plus one root Application recreates every app, your cluster's app layer is in git.
- Secrets are the gap: the repo key and `db-secret` were created by hand. Week 29 closes it; for now list them in the procedure.

- **How to learn this:**
  - Anchor: Bootstrap is the smallest manual set of steps after which git does the rest. Everything else belongs in the repo.
  - Inspect or break: Delete the app namespaces and time the recovery; then uninstall Argo CD and reinstall, checking `argocd app list` until every Application is Synced and Healthy.
  - Recall: Recite the manual steps in order from memory; if you hesitate, that step needs a check in the procedure.
  - Log: Every place you improvised goes in `notes/mistakes.md` and then into the procedure.
  - Next: Week 28 repeats the idea on a second cluster with a second tool.

### Do
1. Delete the app namespaces (`web`, `shop`, `demo`, `db`) and the Applications, keeping Argo CD installed. Then reapply only the root and time how long until everything is Synced and Healthy.
2. Go further: uninstall Argo CD (`kubectl delete -n argocd -f clusters/lab-k3s/argocd/install.yaml` and the namespace), then reinstall from the repo, recreate the repo Secret and `db-secret`, and apply the root.
3. Write the procedure in `notes/week-27.md`: install Argo CD, add repo credentials, create manual secrets, apply root. Mark the manual steps.
4. Decide on your branch and review rule for `main` now that it deploys: at minimum, everything through a pull request. Add it to the README.
5. Break it on purpose: delete the repository Secret (`kubectl -n argocd delete secret -l argocd.argoproj.io/secret-type=repository`) and run `argocd app list`. Read the `ComparisonError` about repository access, then recreate it with `argocd repo add` and watch the Applications recover.
6. Commit, push, open a pull request and merge (Argo CD will sync whatever merges):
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
# manual until week 29: repo credential and db-secret
argocd repo add git@github.com:<you>/k8s-lab.git --ssh-private-key-path ~/.ssh/argocd-k8s-lab
kubectl apply -f clusters/lab-k3s/argocd/root.yaml
argocd app list
```
Mark the repo credential and `db-secret` lines as manual in `notes/week-27.md`; week 29 removes them.
:::

### Check yourself
- How long did the full rebuild of the app layer take?
- Which steps were still manual, and why?
- What happens on lab-k3s now when a pull request merges?

Docs: argo boot ogo

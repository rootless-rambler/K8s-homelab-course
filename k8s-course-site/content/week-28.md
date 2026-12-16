---
week: 28
phase: 7
title: Move everything under GitOps
short: Everything under GitOps
cluster: lab-k3s and lab-kubeadm
branch: phase-07/week-28-gitops-all
summary: Bring your apps from earlier phases under management, along with your Istio configuration on lab-kubeadm and your KubeVirt VMs on lab-k3s. Use Kustomize overlays so each cluster gets its own settings.
lede: You put both clusters under GitOps. Argo CD on lab-k3s takes over KubeVirt, CDI and your VMs in the right order. Flux, bootstrapped on lab-kubeadm, takes over Bookinfo and the Istio configuration. One shared app gets an overlay per cluster, and a single pull request changes both clusters, each with its own settings.
links: flux boot kust ogo
---
lab-k3s keeps Argo CD from last week. lab-kubeadm gets Flux, as the course plan suggests, so you can compare the two on real work. Each folder in the repo must have exactly one owner: one tool, or "manual, documented". Two tools applying the same object fight forever.

### What you'll have by Sunday
- `notes/ownership.md`: every top-level folder, which cluster it's for, and which tool owns it.
- Argo CD Applications for KubeVirt, CDI, storage and `apps/vms` on lab-k3s, ordered with sync waves.
- Flux on lab-kubeadm, bootstrapped into `clusters/lab-kubeadm/flux/`, reconciling Bookinfo, the mesh policies and routes, and the Istio telemetry and addons.
- `apps/web` with overlays for both clusters, deployed by both tools.

## Day 1: Plan the repo for two clusters
Goal: Decide which tool owns which folder, and give the shared web app an overlay for each cluster.

### Learn (25 min)
- A layout that scales: `clusters/<cluster>/` holds each cluster's entry points (the Argo CD root, the Flux sync objects, infrastructure such as KubeVirt or Istio settings), and `apps/<app>/base` plus `apps/<app>/overlays/<cluster>` hold the workloads. The cluster folder says what runs there; the app folder says how.
- Kustomize overlays carry the differences: replica counts, images, hostnames, ingress type, resources. The base must stay valid for every cluster.
- Some things stay outside GitOps on purpose, at least for now: the cluster itself (kubeadm, K3s), the GitOps tool's first install, Istio's Helm charts (installed by `install.sh`, because upgrades need the canary steps you practised), and secrets until next week. Write these down rather than leaving them implicit.

- **How to learn this:**
  - Anchor: One folder, one owner. A table of folder, cluster and tool settles who may change what before two tools can fight.
  - Inspect or break: Run `kubectl kustomize apps/web/overlays/lab-k3s` and the lab-kubeadm overlay, then `diff` them: the only differences should be the intended ones.
  - Recall: List which tool owns each top-level folder under `clusters/`, without looking at `notes/ownership.md`.
  - Log: any folder that two tools could both apply, and any overlay error you hit.
  - Next: Day 2 puts the first non-trivial workloads (KubeVirt and VMs) under Argo CD.
- **Tutorial (optional):** [Ways of structuring your repositories](https://fluxcd.io/flux/guides/repository-structure/). Go to: "Monorepo" and "Repo per environment". Why: it compares layouts you did not build, so you can judge your `clusters/` and `apps/` split against the alternatives. About 10 min.

### Do
1. Start the branch and list every top-level folder under `apps/` and `clusters/`:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-07/week-28-gitops-all
   find apps clusters -maxdepth 2 -type d | sort
   ```
2. Write `notes/ownership.md` as a table: folder, cluster, owner (Argo CD, Flux, script, manual), and the reason. Include the Istio charts and the GitOps installs themselves.
3. Add `apps/web/overlays/lab-kubeadm`: one replica, a different page message (a ConfigMap or an environment variable), and, instead of the Traefik Ingress, its own Gateway (`gatewayClassName: istio`, HTTP on port 80, hostname `web.lab.test`) with an HTTPRoute to the web Service. MetalLB gives the Gateway its own address. Keep the Ingress out of the base if it's there now.
4. Check both overlays render and are valid against each cluster:
   ```bash
   kubectl kustomize apps/web/overlays/lab-k3s | kubectl --context lab-k3s apply --dry-run=server -f -
   kubectl kustomize apps/web/overlays/lab-kubeadm | kubectl --context lab-kubeadm apply --dry-run=server -f -
   diff <(kubectl kustomize apps/web/overlays/lab-k3s) <(kubectl kustomize apps/web/overlays/lab-kubeadm)
   ```
5. Break it on purpose: add a patch in the lab-kubeadm overlay that targets a Deployment name that doesn't exist. Read the Kustomize error. Fix it.
6. Commit: `git add . && git commit -m "feat: web overlay for lab-kubeadm and ownership map"`.

:::details Stuck? Reference ownership table
| Folder | Cluster | Owner | Why |
|---|---|---|---|
| `clusters/lab-k3s/argocd/` | lab-k3s | manual, once | Argo CD's own install and root Application |
| `clusters/lab-k3s/` apps | lab-k3s | Argo CD | root Application |
| `clusters/lab-kubeadm/flux/` | lab-kubeadm | Flux | written by `flux bootstrap` |
| `clusters/lab-kubeadm/istio/` | lab-kubeadm | script | charts installed by `install.sh` before Flux |
| `apps/*/base` | both | the overlay's owner | shared bases, never applied directly |
:::

### Check yourself
- Which folder is each cluster's entry point, and what does it contain?
- What is deliberately not managed by GitOps, and why?
- What's the only difference the diff showed between the two web overlays?

Docs: kust kustref ogo

## Day 2: KubeVirt and VMs under Argo CD
Goal: Let Argo CD install KubeVirt, CDI and the snapshot class, and manage your VMs, in the right order and without fighting `virtctl`.

### Learn (25 min)
- Order matters: the KubeVirt operator before the KubeVirt resource, KubeVirt before any VirtualMachine. Argo CD orders resources within an Application by sync waves (`argocd.argoproj.io/sync-wave`, lower first), and the root's child Applications can carry waves too.
- A dry run of a custom resource fails if its CRD doesn't exist yet. The sync option `SkipDryRunOnMissingResource=true` handles CRs whose CRDs arrive in the same sync.
- `virtctl start` and `stop` work by changing the VM's `spec.runStrategy`. With self-heal on, Argo CD changes it straight back. Either change run state through git, or tell Argo CD to ignore that field with `ignoreDifferences`.
- DataVolumes and their PVCs: Argo CD should own the DataVolume, not the PVC CDI creates. The PVC isn't in git, so it's not pruned, but it shows up in the resource tree.

- **How to learn this:**
  - Anchor: Sync waves give order; `ignoreDifferences` declares who owns a field. Between them they stop Argo CD fighting the operators and `virtctl`.
  - Inspect or break: Read `argocd app get kubevirt` for wave order, `kubectl get vm -A` for state, and stop a VM with `virtctl stop` to watch Argo CD react, then decide with `ignoreDifferences`.
  - Recall: Explain from memory why KubeVirt and CDI must sync before any `VirtualMachine`.
  - Log: Record each OutOfSync that would not go away and which field was the cause.
  - Next: Day 3 starts the same journey with Flux on lab-kubeadm.
- **Tutorial (optional):** [Sync Options](https://argo-cd.readthedocs.io/en/stable/user-guide/sync-options/). Go to: "Skip Dry Run for new custom resources types". Why: it documents the sync option the day's lab uses for KubeVirt custom resources, including when it is and is not safe. About 10 min.

### Do
1. Write three Applications in `clusters/lab-k3s/argocd/apps/`: `kubevirt` (path `clusters/lab-k3s/kubevirt`, wave `-3`, with a `kustomization.yaml` listing the operator and the resource), `cdi` (path `clusters/lab-k3s/cdi`, wave `-2`, with its own `kustomization.yaml`), and `vms` (path `apps/vms`, wave `0`). Add `SkipDryRunOnMissingResource=true` and `ServerSideApply=true` to `kubevirt` and `cdi`, because their CRDs are large.
2. Add an AppProject `lab-infra` for the infrastructure Applications that allows cluster-scoped resources, and keep `lab-apps` restricted.
3. Push through a pull request and watch Argo CD adopt what's already running. Check nothing restarted: `kubectl -n vms get vmi` keeps its age.
   ```bash
   argocd app list
   argocd app get kubevirt
   argocd app get vms
   kubectl -n vms get vmi
   ```
4. Break it on purpose: run `virtctl -n vms stop rocky1` and watch Argo CD start it again. Then add `ignoreDifferences` for `/spec/runStrategy` on VirtualMachines to the `vms` Application, merge, and stop the VM again: it stays stopped. Start it, and decide which behaviour you want for the gate VM. Write the choice in `notes/ownership.md`.
5. Check health: does Argo CD show the VM as Healthy, Progressing or unknown? Look at `argocd app get vms` and the UI. If health is unknown for your version, note it, and look up Argo CD's resource health customisations.
6. Commit: `git add . && git commit -m "feat: kubevirt, cdi and vms under argo cd"`.

:::details Stuck? Reference solution (write yours first)
```yaml clusters/lab-k3s/argocd/apps/kubevirt.yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: kubevirt
  namespace: argocd
  annotations:
    argocd.argoproj.io/sync-wave: "-3"
spec:
  project: lab-infra
  source:
    repoURL: git@github.com:YOUR-USER/k8s-lab.git
    targetRevision: main
    path: clusters/lab-k3s/kubevirt
  destination:
    server: https://kubernetes.default.svc
    namespace: kubevirt
  syncPolicy:
    automated: {prune: false, selfHeal: true}
    syncOptions:
      - ServerSideApply=true
      - SkipDryRunOnMissingResource=true
```
```yaml clusters/lab-k3s/kubevirt/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - kubevirt-operator.yaml
  - kubevirt-cr.yaml
```
```yaml In the vms Application spec
  ignoreDifferences:
    - group: kubevirt.io
      kind: VirtualMachine
      jsonPointers:
        - /spec/runStrategy
```
`prune: false` on infrastructure is deliberate: a bad commit shouldn't be able to uninstall KubeVirt and take every VM with it.
:::

### Check yourself
- Why does the KubeVirt Application need a lower sync wave than `vms`?
- What does `SkipDryRunOnMissingResource` solve?
- Why does `virtctl stop` fight with self-heal, and what are the two ways out?

Docs: argowaves argosync argodiff

## Day 3: Bootstrap Flux on lab-kubeadm
Goal: Install Flux on lab-kubeadm with `flux bootstrap`, so Flux manages itself from `clusters/lab-kubeadm/flux/`.

### Learn (25 min)
- Flux is a set of controllers: `source-controller` fetches git repos, Helm repos and OCI artifacts; `kustomize-controller` applies Kustomizations; `helm-controller` manages HelmReleases; `notification-controller` sends and receives events. There's no web UI by default; you use the `flux` CLI and `kubectl`.
- `flux bootstrap github` installs the controllers, commits their manifests to your repo under the path you give, creates a deploy key, and creates a `GitRepository` and a `Kustomization` named `flux-system` that apply that path. From then on, Flux upgrades itself from git.
- Bootstrap needs a GitHub token with permission to write to the repo and add deploy keys. It's only used during bootstrap; the cluster keeps a read-only deploy key.
- The path must contain only Kubernetes manifests, because Flux applies everything in it. That's why it's `clusters/lab-kubeadm/flux`, not `clusters/lab-kubeadm`, which also holds Helm values and scripts.

- **How to learn this:**
  - Anchor: Flux is a set of controllers and CRDs, and `flux bootstrap` commits Flux's own manifests into git so Flux manages itself.
  - Inspect or break: Run `flux check`, `flux get sources git`, `flux get kustomizations` and `flux tree kustomization flux-system`; pull and read what bootstrap committed.
  - Recall: Name the two objects bootstrap creates for self-management, without notes.
  - Log: Note any token-permission or path error and what the message actually meant.
  - Next: Day 4 uses Flux's `dependsOn` to order Istio configuration.
- **Tutorial (optional):** [Get Started with Flux](https://fluxcd.io/flux/get-started/). Go to: "Install Flux onto your cluster" and "Watch Flux sync the application". Why: it walks the same `flux bootstrap github` flow on a fresh repo and then adds a source and Kustomization by hand, so you see the objects bootstrap generates. About 15 min.

### Do
1. Install the CLI and run the prerequisite check against lab-kubeadm:
   ```bash
   kubectl config use-context lab-kubeadm
   curl -s https://fluxcd.io/install.sh -o /tmp/flux-install.sh && less /tmp/flux-install.sh
   sudo bash /tmp/flux-install.sh
   flux version --client
   flux check --pre
   ```
   The script installs the binary in `/usr/local/bin`. Reading a script before running it with sudo is a habit worth keeping.
2. Create a fine-grained GitHub token for `k8s-lab` only, with read and write access to contents and administration (for deploy keys), and export it for this shell only:
   ```bash
   read -rs GITHUB_TOKEN && export GITHUB_TOKEN
   export GITHUB_USER=$(gh api user -q .login)
   ```
3. Bootstrap. Flux commits to `main`, so merge your branch's work first or accept that main moves:
   ```bash
   flux bootstrap github --owner=$GITHUB_USER --repository=k8s-lab --branch=main \
     --path=clusters/lab-kubeadm/flux --personal
   flux check
   flux get sources git
   flux get kustomizations
   unset GITHUB_TOKEN
   ```
4. Pull the commit Flux made and look at what it wrote: `git pull` on main, then `ls clusters/lab-kubeadm/flux/flux-system/`. Merge main into your branch.
5. Break it on purpose: commit a file with invalid YAML into `clusters/lab-kubeadm/flux/` on a test branch merged to main, and watch `flux get kustomizations` report `Ready False` with the error, while the cluster keeps running the last good state. Revert it with `git revert` and run `flux reconcile kustomization flux-system --with-source`.
6. Delete the token from GitHub when you're done if you don't want it for anything else, and commit your notes: `git add notes && git commit -m "notes: flux bootstrap"`.

:::details Stuck? What a good bootstrap looks like
`flux check` ends with `all checks passed`. `flux get sources git` shows `flux-system` Ready with a revision on `main`. `flux get kustomizations` shows `flux-system` Ready. The pulled commit adds `gotk-components.yaml`, `gotk-sync.yaml` and `kustomization.yaml` under `clusters/lab-kubeadm/flux/flux-system/`.
:::

### Check yourself
- What two objects does `flux bootstrap` create to make Flux manage itself?
- What happened to the cluster when the repo contained invalid YAML?
- Why is the bootstrap path a dedicated folder?

Docs: flux fluxboot fluxcomp

## Day 4: Istio configuration and Bookinfo under Flux
Goal: Let Flux reconcile Bookinfo, the mesh policies and routes, and the Istio telemetry and addons, in dependency order.

### Learn (20 min)
- A Flux `Kustomization` (`kustomize.toolkit.fluxcd.io/v1`, not the same thing as a `kustomization.yaml`) applies a path from a source on an interval, with `prune` to delete removed objects and `dependsOn` to wait for other Kustomizations to be ready first.
- Flux corrects drift when it reconciles, every `interval` (for example 10 minutes) or when you run `flux reconcile`. Argo CD's self-heal reacts to cluster changes within seconds. Both end in the same place; the timing differs.
- `wait: true` or `healthChecks` make a Kustomization Ready only when what it applied is healthy, which is what `dependsOn` waits for.

- **How to learn this:**
  - Anchor: `dependsOn` orders Flux Kustomizations, and `Ready` is the controller's verdict on the last attempt, not a guarantee that the app works.
  - Inspect or break: Use `flux get kustomizations`, `kubectl -n flux-system describe kustomization <name>` and `istioctl analyze`; commit a valid but wrong route to see Flux apply it faithfully.
  - Recall: Recall the order Bookinfo, policies, routes and telemetry apply in, and why.
  - Log: each case where Ready was True but behaviour was wrong.
  - Next: Day 5 compares both tools on the same app and adds a Flux HelmRelease.

### Do
1. Write `clusters/lab-kubeadm/flux/istio-config.yaml` with Kustomizations, all from the `flux-system` GitRepository:
   - `istio-addons`: path `./clusters/lab-kubeadm/istio/addons` (week 20), plus the Telemetry file.
   - `bookinfo`: path `./apps/bookinfo/overlays/lab-kubeadm`, `wait: true`.
   - `bookinfo-policies`: path `./apps/bookinfo/policies`, `dependsOn: bookinfo`.
   - `bookinfo-routing`: path `./apps/bookinfo/routing`, `dependsOn: bookinfo`.
2. Make sure each path has a `kustomization.yaml` (Flux generates one if it's missing, but an explicit one is clearer) and that nothing in those folders is also applied by a script.
3. Merge through a pull request and watch Flux adopt the running objects:
   ```bash
   flux get kustomizations --watch
   flux tree kustomization bookinfo
   drills/istio/matrix.sh && drills/istio/split.sh
   ```
4. Test drift and correction: delete the `reviews` HTTPRoute by hand, check it's gone, then `flux reconcile kustomization bookinfo-routing` and see it back. Change a weight in git and time how long until the split changes without running reconcile.
5. Break it on purpose: introduce the `wronghost` fault from week 21 in git (an HTTPRoute parent named `review`). Flux applies it happily, because it's valid YAML. Find it with `istioctl analyze` as before, then fix it with `git revert`. Note that GitOps rolls out mistakes as reliably as fixes, which is why next week adds checks before merge.
6. Commit: `git add . && git commit -m "feat: bookinfo and istio config under flux"`.

:::details Stuck? Reference solution (write yours first)
```yaml clusters/lab-kubeadm/flux/istio-config.yaml
apiVersion: kustomize.toolkit.fluxcd.io/v1
kind: Kustomization
metadata:
  name: istio-addons
  namespace: flux-system
spec:
  interval: 10m
  path: ./clusters/lab-kubeadm/istio/addons
  prune: true
  sourceRef:
    kind: GitRepository
    name: flux-system
---
apiVersion: kustomize.toolkit.fluxcd.io/v1
kind: Kustomization
metadata:
  name: bookinfo
  namespace: flux-system
spec:
  interval: 10m
  path: ./apps/bookinfo/overlays/lab-kubeadm
  prune: true
  wait: true
  timeout: 5m
  sourceRef:
    kind: GitRepository
    name: flux-system
---
apiVersion: kustomize.toolkit.fluxcd.io/v1
kind: Kustomization
metadata:
  name: bookinfo-policies
  namespace: flux-system
spec:
  dependsOn:
    - name: bookinfo
  interval: 10m
  path: ./apps/bookinfo/policies
  prune: true
  sourceRef:
    kind: GitRepository
    name: flux-system
---
apiVersion: kustomize.toolkit.fluxcd.io/v1
kind: Kustomization
metadata:
  name: bookinfo-routing
  namespace: flux-system
spec:
  dependsOn:
    - name: bookinfo
  interval: 10m
  path: ./apps/bookinfo/routing
  prune: true
  sourceRef:
    kind: GitRepository
    name: flux-system
```
:::

### Check yourself
- What's the difference between a Flux `Kustomization` and a `kustomization.yaml`?
- How long did Flux take to undo a manual deletion without `flux reconcile`, and why?
- Why did GitOps roll out the `wronghost` mistake, and what would have stopped it?

Docs: fluxks kust analyze

## Day 5: The shared app on both clusters, and Flux with Helm
Goal: Deploy `apps/web` to lab-kubeadm with Flux and to lab-k3s with Argo CD, manage a Helm chart with Flux, and compare the two tools.

### Learn (20 min)
- Flux manages Helm charts with a `HelmRepository` (`source.toolkit.fluxcd.io/v1`) and a `HelmRelease` (`helm.toolkit.fluxcd.io/v2`). Unlike Argo CD, Flux creates a real Helm release, so `helm list` shows it.
- `flux suspend` and `flux resume` pause reconciliation of one object, which is how you make an emergency manual change without Flux undoing it. Argo CD's equivalent is turning off automated sync for an Application.
- A single change to `apps/web/base` now reaches two clusters through two tools. The overlays decide what's different.

- **How to learn this:**
  - Anchor: Same repo, two reconcilers: map Application to Kustomization and `HelmRelease`, and compare how each reports drift.
  - Inspect or break: Run `flux diff kustomization web --path <path>`, `argocd app diff web`, `flux get helmreleases -A` and `helm list -A` on each cluster.
  - Recall: Write a three-row table of Argo CD vs Flux terms (source, apply unit, Helm unit) from memory.
  - Log: Record where the two tools disagreed in vocabulary or behaviour and which you found easier to debug.
  - Next: Day 6 audits both clusters for anything still managed by hand.
- **Tutorial (optional):** [Manage Helm Releases](https://fluxcd.io/flux/guides/helmreleases/). Go to: "Define a chart source" and "Define a Helm release". Why: it shows `HelmRepository` and `HelmRelease` variants (chart template versus chart reference) that the day's lab uses only one of. About 15 min.

### Do
1. Write `clusters/lab-kubeadm/flux/web.yaml`: a Kustomization for `./apps/web/overlays/lab-kubeadm` with `targetNamespace` left to the overlay. Merge it, and check the page through the web Gateway with `curl -H 'Host: web.lab.test' http://$(kubectl -n web get gateway -o jsonpath='{.items[0].status.addresses[0].value}')/`.
2. Write `clusters/lab-kubeadm/flux/podinfo.yaml`: a HelmRepository for `https://stefanprodan.github.io/podinfo` and a HelmRelease in namespace `demo` with a pinned chart version and values that differ from lab-k3s (for example a different `ui.message`). Merge and check:
   ```bash
   flux get helmreleases -A
   helm -n demo list
   ```
3. Make one change in `apps/web/base` (for example a new label or a resource request) through a single pull request, and watch both clusters pick it up: `argocd app get web` on lab-k3s and `flux get kustomizations web` on lab-kubeadm.
4. Practise an emergency change: `flux suspend kustomization web`, scale web by hand on lab-kubeadm, confirm it stays, then `flux resume kustomization web` and watch it go back. Do the equivalent with Argo CD on lab-k3s.
5. Break it on purpose: set the HelmRelease chart version to one that doesn't exist. Read `flux get helmreleases` and `kubectl -n demo describe helmrelease podinfo`. Fix it.
6. Write `notes/argo-vs-flux.md` (UI, drift timing, Helm handling, multi-cluster model, bootstrap, what you preferred) and commit: `git add . && git commit -m "feat: web and podinfo on lab-kubeadm via flux"`.

:::details Stuck? Reference solution (write yours first)
```yaml clusters/lab-kubeadm/flux/podinfo.yaml
apiVersion: source.toolkit.fluxcd.io/v1
kind: HelmRepository
metadata:
  name: podinfo
  namespace: flux-system
spec:
  interval: 1h
  url: https://stefanprodan.github.io/podinfo
---
apiVersion: helm.toolkit.fluxcd.io/v2
kind: HelmRelease
metadata:
  name: podinfo
  namespace: demo
spec:
  interval: 10m
  chart:
    spec:
      chart: podinfo
      version: 6.17.0         # pin the version you tested
      sourceRef:
        kind: HelmRepository
        name: podinfo
        namespace: flux-system
  values:
    replicaCount: 1
    ui:
      message: Hello from lab-kubeadm via Flux
```
The `demo` namespace must exist: add a Namespace manifest to the same folder.
:::

### Check yourself
- Why does `helm list` show podinfo on lab-kubeadm but not on lab-k3s?
- How do you make a temporary manual change with each tool without it being reverted?
- After one pull request to `apps/web/base`, what differed between the two clusters, and why?

Docs: fluxhelm fluxks argo

## Day 6 (weekend): Prove both clusters follow git
Goal: Check that nothing on either cluster is managed by hand any more except what `notes/ownership.md` says, then merge. Allow about 3 hours.

### Learn (10 min)
- Drift you don't know about is the enemy of a rebuild. Listing what each tool manages, and comparing it with what's in the cluster, shows anything left over from earlier phases.
- Phase 7 gate: "Both clusters come back from the repo with one documented procedure, and a `git revert` rolls back a bad change." Week 30 does it for real; this weekend makes sure it can work.

- **How to learn this:**
  - Anchor: Drift you do not know about breaks a rebuild. An inventory of unmanaged objects is the proof the repo is complete.
  - Inspect or break: Run the unmanaged-object queries on both clusters; create a stray object and confirm the query finds it.
  - Recall: State, without notes, the ownership of each cluster's namespaces.
  - Log: every unmanaged object and the decision (adopt, delete, accept).
  - Next: Week 29 closes the remaining gap, secrets, and adds checks before merge.

### Do
1. On lab-k3s, list namespaces and workloads not managed by Argo CD: `kubectl get deploy,sts,ds,vm -A -o json | jq -r '.items[] | select(.metadata.labels["app.kubernetes.io/instance"] == null and .metadata.annotations["argocd.argoproj.io/tracking-id"] == null) | "\(.metadata.namespace)/\(.kind)/\(.metadata.name)"'`. Classify each: system (K3s, Argo CD itself), to bring under GitOps, or to delete.
2. On lab-kubeadm, do the same with Flux's labels (`kustomize.toolkit.fluxcd.io/name`, `helm.toolkit.fluxcd.io/name`).
3. Bring the remaining app objects under one of the tools or delete them, and update `notes/ownership.md`.
4. Draft the full rebuild procedure for both clusters in `notes/rebuild.md`: cluster build scripts, GitOps install, secrets (still manual until next week), then the root Application or bootstrap.
5. Break it on purpose: create a stray object with `kubectl --context lab-kubeadm -n web create configmap stray --from-literal=a=b`, rerun the Flux label query from step 2 and confirm the stray ConfigMap shows up as unmanaged. Delete it again.
6. Commit, push, open a pull request and merge:
   ```bash
   git add . && git commit -m "notes: week 28 everything under gitops" && git push -u origin phase-07/week-28-gitops-all
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Stuck? Reference classification
| Object | Class | Action |
|---|---|---|
| `kube-system`, `argocd`, `flux-system` workloads | system | leave |
| a Deployment with no tracking label in an app namespace | to adopt | move its manifest into the overlay |
| leftover test objects from earlier phases | delete | `kubectl delete` and note it |
:::

### Check yourself
- Which objects on each cluster are still managed by hand, and is each one in your ownership notes?
- Which secrets does the rebuild still need you to create by hand?
- What would happen if both tools were pointed at the same folder?

Docs: flux argo ogo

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
Last week Argo CD took over the apps on lab-k3s. This week **both** clusters follow git, including the hard parts: KubeVirt and your VMs on lab-k3s, and the Istio configuration and Bookinfo on lab-kubeadm. lab-k3s keeps Argo CD. lab-kubeadm gets **Flux**, the other big GitOps tool, so you can compare the two on real work. They do the same job (pull from git, reconcile, correct drift) with different words and different habits, and you'll build a little translation table as you go.

One rule runs through the whole week: **each folder in the repo has exactly one owner**, either one tool or "manual, documented". Two tools applying the same object fight forever, each undoing the other. Each day explains the idea before you touch anything; you need last week's Argo CD setup and the Istio and Bookinfo folders from weeks 16 to 21.

:::note
**Outside reading this week: none.** Every day is self-contained, including how to create the GitHub token Flux needs. The links at the bottom of each day are extras.
:::

### What you'll have by Sunday
- `notes/ownership.md`: every top-level folder, which cluster it's for, and which tool owns it.
- Argo CD Applications for KubeVirt, CDI, storage and `apps/vms` on lab-k3s, ordered with sync waves.
- Flux on lab-kubeadm, bootstrapped into `clusters/lab-kubeadm/flux/`, reconciling Bookinfo, the mesh policies and routes, and the Istio telemetry and addons.
- `apps/web` with overlays for both clusters, deployed by both tools.

### This week's git habit
- Work on the branch `phase-07/week-28-gitops-all`, created on Day 1.
- Every day ends with a commit; changes reach a cluster only by merging to `main`.
- On Day 3, `flux bootstrap` commits to `main` by itself. Pull afterwards and merge `main` into your branch.
- Never commit tokens or private keys; the Flux bootstrap token lives only in your shell for a few minutes.

## Day 1: Plan the repo for two clusters
Goal: Decide which tool owns which folder, and give the shared web app an overlay for each cluster.

:::note
**Outside reading needed today: none.** Everything you need, including a recap of Kustomize overlays and the Gateway you'll write, is on this page.
:::

### Learn (25 min)

#### The problem: one repo, two clusters, two tools
Until now each folder in your repo was applied by one person (you) to one cluster. This week two GitOps tools read the same repo. Without a plan, sooner or later both will apply the same object, or a tool will apply a folder meant for the other cluster. The fix is a plan written before anyone writes YAML: where things live, and who owns what.

#### Two kinds of folder
A layout that scales separates **where** from **what**:

```text Repo layout
clusters/                        WHERE: one folder per cluster, its entry points
  lab-k3s/
    argocd/        root.yaml, apps/, projects/      ← Argo CD's world
    kubevirt/  cdi/                                  ← infrastructure for this cluster
  lab-kubeadm/
    flux/          flux-system/, *.yaml              ← Flux's world (Day 3)
    istio/         install.sh, values, addons/       ← Istio's Helm charts and extras
    kubevirt/  vms/
apps/                            WHAT: how each app is built
  web/
    base/                        shared by every cluster
    overlays/lab-k3s/            lab-k3s's differences
    overlays/lab-kubeadm/        lab-kubeadm's differences
  bookinfo/  podinfo/  vms/ ...
```

The cluster folder says *what runs there*; the app folder says *how it's built*. A cluster folder points at app overlays; an app never points at a cluster.

#### One folder, one owner
Write it down as a table: folder, cluster, owner, why. Owners can be:
- **Argo CD** (through the root Application on lab-k3s),
- **Flux** (through its sync objects on lab-kubeadm),
- **script** (something run on purpose, like Istio's `install.sh`),
- **manual, documented** (done by hand, with the steps in your notes).

"Manual" is allowed; *undocumented* is not. Some things stay outside GitOps on purpose:
- the clusters themselves (kubeadm, K3s);
- each GitOps tool's first install (something has to plant the seed);
- Istio's Helm charts, installed by `install.sh`, because upgrades need the careful canary steps you practised in week 21. Istio's *configuration* (routes, policies, telemetry) does go to Flux;
- Secrets, until next week.

#### Overlays: the same app, different settings
Recap from week 2: a Kustomize **base** holds the common YAML; an **overlay** points at the base and lists only the differences (patches, extra files, a different replica count). The base must be valid on every cluster, so anything cluster-specific, such as how traffic gets in, belongs in overlays.

Traffic gets in differently on the two clusters:
- lab-k3s uses Traefik and an **Ingress**.
- lab-kubeadm uses Istio's **Gateway API** support: a `Gateway` (the front door, which Istio turns into a LoadBalancer Service that MetalLB gives an address from `192.168.122.200`–`220`) and an `HTTPRoute` (which requests go to which Service).

So the Ingress moves out of the base into the lab-k3s overlay, and the lab-kubeadm overlay adds a Gateway and an HTTPRoute.

```yaml apps/web/overlays/lab-kubeadm/gateway.yaml, annotated
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: web
spec:
  gatewayClassName: istio            # Istio implements this Gateway
  listeners:
    - name: http
      protocol: HTTP
      port: 80
      hostname: web.lab.test         # only requests for this host
---
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: web
spec:
  parentRefs:
    - name: web                      # attach to the Gateway above (same namespace)
  hostnames: [web.lab.test]
  rules:
    - backendRefs:
        - name: web                  # the web Service from the base
          port: 80
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| Entry point | The folder a GitOps tool starts reading from for a cluster |
| Ownership map | A table of folder, cluster and owner |
| Base / overlay | Shared YAML / one cluster's differences on top of it |
| Gateway | Gateway API front door; Istio turns it into a LoadBalancer Service |
| HTTPRoute | Gateway API rule sending matching requests to a Service |

### Do
1. **Start the branch and list the folders.**
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-07/week-28-gitops-all
   find apps clusters -maxdepth 2 -type d | sort
   ```
   You should see something like `apps/bookinfo`, `apps/db`, `apps/podinfo`, `apps/shop`, `apps/vms`, `apps/web`, `clusters/lab-k3s/argocd`, `clusters/lab-k3s/cdi`, `clusters/lab-k3s/kubevirt`, `clusters/lab-kubeadm/istio`, `clusters/lab-kubeadm/kubevirt`, `clusters/lab-kubeadm/vms` and so on. Your list is the input to the next step.

2. **Write `notes/ownership.md`** as a table: folder, cluster, owner (Argo CD, Flux, script, manual), and the reason. Include the Istio charts and the GitOps installs themselves. Mark folders that don't have an owner yet with `TBD (Day 2/4/5)`; you'll fill them in as the week goes. The reference table at the end of today is a starting point.

3. **Add the lab-kubeadm overlay for web.**
   - If `apps/web/base/kustomization.yaml` lists the Ingress, move the Ingress file into `apps/web/overlays/lab-k3s/` and list it there instead.
   - Create `apps/web/overlays/lab-kubeadm/` with a `kustomization.yaml` that uses `../../base`, sets `namespace: web`, sets one replica, changes the page message, and adds `gateway.yaml` (annotated above) and a copy of the lab-k3s overlay's `namespace.yaml` (Flux, unlike Argo CD, has no "create namespace" option). For the message: the week 2 base generates the `web-html` ConfigMap from `index.html`, so give the overlay its own `index.html` and a `configMapGenerator` entry for `web-html` with `behavior: replace`.

4. **Check both overlays render and are valid against each cluster.** A server dry run doesn't create the Namespace it's given, so objects for a namespace that doesn't exist yet fail with `namespaces "web" not found`. Create `web` on lab-kubeadm first; Flux adopts it on Day 5:
   ```bash
   kubectl --context lab-kubeadm create namespace web
   kubectl kustomize apps/web/overlays/lab-k3s | kubectl --context lab-k3s apply --dry-run=server -f -
   kubectl kustomize apps/web/overlays/lab-kubeadm | kubectl --context lab-kubeadm apply --dry-run=server -f -
   diff <(kubectl kustomize apps/web/overlays/lab-k3s) <(kubectl kustomize apps/web/overlays/lab-kubeadm)
   ```
   You should see each object `... (server dry run)` with `unchanged` or `configured` on lab-k3s (Argo CD already runs it; if you moved the Ingress, nothing changes for the cluster) and `created` on lab-kubeadm. The `diff` should show only the differences you meant: the replica count, the message, Ingress on one side and Gateway plus HTTPRoute on the other. Anything else is an accident in the base. `--dry-run=server` asks the real API server, so it also catches unknown kinds: if lab-kubeadm says `no matches for kind "Gateway"`, the Gateway API CRDs aren't installed there (they were in week 16).

   Because Argo CD watches `apps/web/overlays/lab-k3s` on `main`, moving the Ingress only reaches lab-k3s when this branch merges. That's fine; the dry run showed it won't change anything there.

5. **Break it on purpose: patch something that doesn't exist.** In the lab-kubeadm overlay, add a patch that targets a Deployment called `webb`:
   ```yaml
   patches:
     - target: {kind: Deployment, name: webb}
       patch: |-
         - op: replace
           path: /spec/replicas
           value: 1
   ```
   Render the overlay:
   ```bash
   kubectl kustomize apps/web/overlays/lab-kubeadm
   ```
   Depending on your Kustomize version you'll see either an error like `no matches for Id Deployment.v1.apps/webb` (for a strategic-merge patch) or, for this `target` form, **no error at all**: the patch simply applies to nothing. The second case is the dangerous one; check the rendered replica count to see whether your patch took effect. Fix the name.

6. **Commit.**
   ```bash
   git add apps/web notes && git commit -m "feat: web overlay for lab-kubeadm and ownership map"
   ```

:::details Stuck? Reference ownership table
| Folder | Cluster | Owner | Why |
|---|---|---|---|
| `clusters/lab-k3s/argocd/install.yaml`, `root.yaml` | lab-k3s | manual, once | Argo CD's own install and the seed |
| `clusters/lab-k3s/argocd/apps/`, `projects/` | lab-k3s | Argo CD | the root Application |
| `clusters/lab-k3s/kubevirt/`, `cdi/` | lab-k3s | Argo CD (Day 2) | infrastructure Applications |
| `apps/vms/` | lab-k3s | Argo CD (Day 2) | VMs |
| `clusters/lab-kubeadm/flux/` | lab-kubeadm | Flux | written by `flux bootstrap` (Day 3) |
| `clusters/lab-kubeadm/istio/` charts | lab-kubeadm | script | installed by `install.sh` before Flux |
| `clusters/lab-kubeadm/istio/addons/` | lab-kubeadm | Flux (Day 4) | telemetry and addons |
| `clusters/lab-kubeadm/kubevirt/` | lab-kubeadm | script | `install.sh` from week 26 |
| `clusters/lab-kubeadm/vms/` | lab-kubeadm | manual, documented | `mig1` from week 26, kept stopped; apply by hand when needed |
| `apps/bookinfo/` | lab-kubeadm | Flux (Day 4) | the mesh demo |
| `apps/web/overlays/<cluster>` | each | that cluster's tool | Argo CD on lab-k3s, Flux on lab-kubeadm |
| `apps/*/base` | both | the overlay's owner | shared bases, never applied directly |
:::

### Check yourself

:::details Which folder is each cluster's entry point, and what does it contain?
`clusters/lab-k3s/argocd/` (Argo CD's install, the root Application, the child Applications and projects) and `clusters/lab-kubeadm/flux/` (Flux's own manifests and the Flux objects that point at app folders).
:::

:::details What is deliberately not managed by GitOps, and why?
The clusters themselves, the first install of each GitOps tool (something must plant the seed), Istio's Helm charts (upgrades need hand-held canary steps), and Secrets until week 29. Each is listed in `notes/ownership.md` with its manual procedure.
:::

:::details What's the only difference the diff showed between the two web overlays?
Only the intended ones: replica count, page message, and the Ingress on lab-k3s versus Gateway plus HTTPRoute on lab-kubeadm. Anything else means the base or an overlay has an accident.
:::

:::details Why must the base be valid on every cluster?
Every overlay builds on it. Anything cluster-specific in the base (like an Ingress for Traefik) ends up on every cluster, where it may not work or may conflict.
:::

Docs: kust kustref ogo

## Day 2: KubeVirt and VMs under Argo CD
Goal: Let Argo CD install KubeVirt, CDI and the snapshot class, and manage your VMs, in the right order and without fighting `virtctl`.

:::note
**Outside reading needed today: none.** Everything you need, including the sync options used, is explained on this page.
:::

### Learn (25 min)

#### The problem: things that must happen in order, and a remote control that argues
Apps like `web` are simple: a few objects in any order. KubeVirt isn't. A `VirtualMachine` only makes sense after KubeVirt's CRDs exist, which only happens after the operator has run, which is applied from its own manifest. And `virtctl stop`, which you've used for weeks, works by changing the VM object, which Argo CD's self-heal will promptly change back. Today you solve both.

#### Order: building a house
You can't hang a door before the walls are up, or put up walls before the foundation. For KubeVirt:

```text Build order on lab-k3s
wave -3  kubevirt   operator + KubeVirt resource      (foundation)
wave -2  cdi        CDI operator + CDI resource       (walls)
wave -2  storage    VolumeSnapshotClass               (walls)
wave  0  vms        sizing, DataVolumes, VMs, Services, policies   (doors and furniture)
```

Argo CD orders with **sync waves**: the annotation `argocd.argoproj.io/sync-wave: "<number>"`, lowest first. Two places use it:
- **Inside one Application**, Argo CD applies wave `-1` objects, waits for them to be healthy, then wave `0`, and so on.
- **On child Applications** of the root, the waves order when the root *creates* each child. One catch: Argo CD doesn't judge an Application object's health by default, so the root won't wait for `kubevirt` to be *ready* before creating `vms`; it only creates them in order.

That catch is why the `vms` Application also gets a **retry** policy: if its first sync fails because KubeVirt's CRDs aren't ready yet, Argo CD tries again with growing pauses until they are. On today's cluster KubeVirt is already running, so the order matters mostly for the day you rebuild from nothing (week 30).

#### "That kind doesn't exist": `SkipDryRunOnMissingResource`
Before applying, Argo CD does a dry run of every object. A dry run of a `KubeVirt` resource fails if the `KubeVirt` CRD doesn't exist yet, even when the CRD is in the same sync, a few lines earlier. The sync option `SkipDryRunOnMissingResource=true` says "if the kind is unknown, skip the dry run for that object and try it for real in order". And `ServerSideApply=true` makes Argo CD apply server-side, for the same reason as Argo CD's own install: the CRDs are too large for the client-side annotation.

#### The remote control that argues: `virtctl` versus self-heal
`virtctl stop rocky1` doesn't send a signal to QEMU. It edits the VM: `spec.runStrategy: Always` becomes `Halted`, and KubeVirt then stops the VM. That's a change to a field that Argo CD compares. With self-heal on, Argo CD sees "git says `Always`, cluster says `Halted`", and changes it back. The VM starts again. Picture two people with a light switch: you turn it off, the thermostat turns it back on.

Two ways out, and you choose one:
1. **Run state through git**: to stop a VM, change `runStrategy` in git and merge. Slow for a quick test, but the repo always tells the truth.
2. **Give the field away**: `ignoreDifferences` on `/spec/runStrategy` for VirtualMachines, so Argo CD no longer compares it and `virtctl start`/`stop` work as before. Git then doesn't say whether the VM is running.

#### DataVolumes and the PVCs CDI makes
In git you have DataVolumes; CDI creates a PVC for each. Argo CD tracks the DataVolume (it's in git). The PVC isn't in git, so Argo CD shows it in the tree as a child but never prunes it.

#### Infrastructure needs a wider fence
`lab-apps` only allows Namespaces at cluster scope. KubeVirt's operator manifest contains CRDs, ClusterRoles, webhooks and more, all cluster-scoped. So infrastructure gets its own AppProject, `lab-infra`, which allows cluster-scoped kinds. Apps stay in the narrow fence.

And for infrastructure, set `prune: false`. A bad commit that deleted `kubevirt-operator.yaml` must not be able to uninstall KubeVirt and take every VM with it.

```yaml clusters/lab-k3s/argocd/apps/kubevirt.yaml, annotated
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: kubevirt
  namespace: argocd
  annotations:
    argocd.argoproj.io/sync-wave: "-3"   # the root creates this child first
spec:
  project: lab-infra                     # the wider fence
  source:
    repoURL: git@github.com:YOUR-USER/k8s-lab.git
    targetRevision: main
    path: clusters/lab-k3s/kubevirt      # needs a kustomization.yaml listing the two manifests
  destination:
    server: https://kubernetes.default.svc
    namespace: kubevirt
  syncPolicy:
    automated: {prune: false, selfHeal: true}   # never auto-delete infrastructure
    syncOptions:
      - ServerSideApply=true                    # big CRDs
      - SkipDryRunOnMissingResource=true        # the KubeVirt CR's CRD arrives in the same sync
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| Sync wave | Order annotation; lower waves are applied (and, inside an app, healthy) first |
| `SkipDryRunOnMissingResource` | Don't dry-run objects whose kind doesn't exist yet |
| `ServerSideApply=true` | Argo CD applies server-side, avoiding the annotation size limit |
| `retry` | Re-run a failed automated sync, with back-off |
| `runStrategy` | The VM field that says whether it should run; `virtctl start`/`stop` edit it |

### Do
1. **Give each infrastructure folder a `kustomization.yaml`** and write the Applications. Argo CD renders a folder with a `kustomization.yaml` through Kustomize, so only the files you list are applied; without one it applies every YAML file it finds in the folder, wanted or not.
   ```bash
   ls clusters/lab-k3s/kubevirt clusters/lab-k3s/cdi clusters/lab-k3s/storage
   ```
   Write `kustomization.yaml` in each: `kubevirt` lists `kubevirt-operator.yaml` and `kubevirt-cr.yaml`; `cdi` lists `cdi-operator.yaml` and `cdi-cr.yaml`; `storage` lists `volumesnapshotclass.yaml` (and the snapshot CRD files if you saved them there in week 24). Check each renders:
   ```bash
   for d in kubevirt cdi storage; do echo "== $d"; kubectl kustomize clusters/lab-k3s/$d | grep -c '^kind:'; done
   ```
   You should see a count for each, dozens for the two operators. Then write four Applications in `clusters/lab-k3s/argocd/apps/`: `kubevirt` (annotated above, wave `-3`), `cdi` (path `clusters/lab-k3s/cdi`, namespace `cdi`, wave `-2`), `storage` (path `clusters/lab-k3s/storage`, wave `-2`), all in project `lab-infra` with `prune: false` and the two sync options; and `vms` (path `apps/vms`, namespace `vms`, wave `0`, project `lab-apps`, with a `retry` block, `SkipDryRunOnMissingResource=true` and `CreateNamespace=true`, so a rebuild in week 30 doesn't need the namespace made by hand). Full files are in the reference solution.

2. **Write the `lab-infra` project and widen `lab-apps` for `vms`.** `clusters/lab-k3s/argocd/projects/lab-infra.yaml`: your repo as the only source, the local cluster with namespaces `kubevirt` and `cdi`, and all cluster-scoped kinds allowed. In `lab-apps`, add `vms` to the destinations (its Namespace permission is already there). Add `kube-system` to `lab-infra` too, as the `storage` Application's destination; its objects are cluster-scoped, so the namespace is only a formality.

3. **Merge and watch Argo CD adopt what's already running.** Note the VMI's age first, then pull request and merge:
   ```bash
   kubectl -n vms get vmi
   git add clusters && git commit -m "feat: kubevirt, cdi, storage and vms under argo cd"
   git push -u origin phase-07/week-28-gitops-all && gh pr create --fill --base main && gh pr merge --merge
   argocd app get root --refresh >/dev/null; sleep 30
   argocd app list
   argocd app get kubevirt | head -20
   argocd app get vms
   kubectl -n vms get vmi
   ```
   You should see the four new Applications appear and go `Synced`. `argocd app get kubevirt` lists dozens of objects (CRDs, roles, the operator Deployment, the `KubeVirt` resource). `vms` lists your VirtualMachine, DataVolumes, Services, policies, sizing and the notes app. Most important: `kubectl -n vms get vmi` shows the **same AGE** as before. Adoption didn't restart anything, because the objects already matched git.

   If an Application stays `OutOfSync` on one object, open its **Diff** in the UI. Operators often fill in default fields; if the diff shows a field the operator sets, either add it to git or add an `ignoreDifferences` entry for it. Write each case in `notes/mistakes.md`. If `kubevirt` says something like `resource :ClusterRole is not permitted in project lab-infra`, the project's `clusterResourceWhitelist` is missing `{group: '*', kind: '*'}`.

4. **Break it on purpose: `virtctl` versus self-heal.**
   ```bash
   virtctl -n vms stop rocky1
   kubectl -n vms get vm rocky1 -w
   ```
   You should see `Stopping`, then within seconds `Starting` and `Running` again: Argo CD saw `runStrategy: Halted`, compared it with `Always` in git, and put it back. `Ctrl+C`. Now give the field away: add to the `vms` Application spec

   ```yaml
   ignoreDifferences:
     - group: kubevirt.io
       kind: VirtualMachine
       jsonPointers:
         - /spec/runStrategy
   ```
   merge it through a pull request, and stop the VM again. This time it stays `Stopped`, and `argocd app get vms` still says `Synced`. Start it again:
   ```bash
   virtctl -n vms start rocky1
   ```
   Decide which behaviour you want for the gate VM (a VM that's always on because git says so, or a VM you can switch with `virtctl`), keep or remove the block accordingly, and write the choice and reason in `notes/ownership.md`.

5. **Check health.** Look at `argocd app get vms` and the UI's tree for rocky1. Recent Argo CD releases ship health checks for KubeVirt's `VirtualMachine` and CDI's `DataVolume`, so you should see them `Healthy` (or `Progressing` while a DataVolume imports). If your release shows no health for them, note it; Argo CD lets you add health checks for any kind with small Lua scripts in its `argocd-cm` ConfigMap ("resource health customisations"), which you can look into later.

6. **Commit.** Update `notes/ownership.md` with the four new owners.
   ```bash
   git add . && git commit -m "notes: kubevirt ownership and runStrategy decision"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml clusters/lab-k3s/kubevirt/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - kubevirt-operator.yaml
  - kubevirt-cr.yaml
```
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
`cdi.yaml` and `storage.yaml` are the same with name, path, namespace (`cdi`; `storage` can use `kube-system`, its objects are cluster-scoped) and wave `"-2"` changed.
```yaml clusters/lab-k3s/argocd/apps/vms.yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: vms
  namespace: argocd
  annotations:
    argocd.argoproj.io/sync-wave: "0"
spec:
  project: lab-apps
  source:
    repoURL: git@github.com:YOUR-USER/k8s-lab.git
    targetRevision: main
    path: apps/vms
  destination:
    server: https://kubernetes.default.svc
    namespace: vms
  syncPolicy:
    automated: {prune: true, selfHeal: true}
    syncOptions:
      - SkipDryRunOnMissingResource=true
      - CreateNamespace=true
    retry:
      limit: 10
      backoff: {duration: 30s, factor: 2, maxDuration: 10m}
  ignoreDifferences:              # only if you chose to let virtctl own run state
    - group: kubevirt.io
      kind: VirtualMachine
      jsonPointers:
        - /spec/runStrategy
```
```yaml clusters/lab-k3s/argocd/projects/lab-infra.yaml
apiVersion: argoproj.io/v1alpha1
kind: AppProject
metadata:
  name: lab-infra
  namespace: argocd
spec:
  description: Cluster infrastructure on lab-k3s
  sourceRepos:
    - git@github.com:YOUR-USER/k8s-lab.git
  destinations:
    - {server: https://kubernetes.default.svc, namespace: kubevirt}
    - {server: https://kubernetes.default.svc, namespace: cdi}
    - {server: https://kubernetes.default.svc, namespace: kube-system}
  clusterResourceWhitelist:
    - {group: '*', kind: '*'}
```
`prune: false` on infrastructure is deliberate: a bad commit shouldn't be able to uninstall KubeVirt and take every VM with it. Note that `apps/vms` contains the standalone DataVolumes, so `prune: true` there means removing a DataVolume file from git deletes the disk. If that worries you, set `prune: false` on `vms` too, or annotate the DataVolumes with `argocd.argoproj.io/sync-options: Prune=false`.
:::

### Check yourself

:::details Why does the KubeVirt Application need a lower sync wave than `vms`?
A VirtualMachine can't be created until KubeVirt's CRDs exist, and they come from the operator in the `kubevirt` Application. The lower wave makes the root create `kubevirt` first; the retry on `vms` covers the time KubeVirt needs to become ready.
:::

:::details What does `SkipDryRunOnMissingResource` solve?
Argo CD dry-runs every object before applying. Objects whose kind doesn't exist yet (the `KubeVirt` CR before its CRD) fail the dry run, even if the CRD is in the same sync. The option skips the dry run for those objects.
:::

:::details Why does `virtctl stop` fight with self-heal, and what are the two ways out?
`virtctl stop` sets the VM's `spec.runStrategy` to `Halted`; self-heal sees it differ from git and sets it back. Either change run state only through git, or tell Argo CD to ignore `/spec/runStrategy` with `ignoreDifferences`.
:::

:::details Why `prune: false` on the infrastructure Applications?
So a mistaken commit (a deleted or moved file) can't make Argo CD delete KubeVirt or CDI, which would take every VM and import with it. Removing infrastructure should be a deliberate manual step.
:::

Docs: argowaves argosync argodiff

## Day 3: Bootstrap Flux on lab-kubeadm
Goal: Install Flux on lab-kubeadm with `flux bootstrap`, so Flux manages itself from `clusters/lab-kubeadm/flux/`.

:::note
**Outside reading needed today: none.** You will click through GitHub's website once, to create a short-lived token (step 2 gives the exact menu path and permissions). There's nothing to read there.
:::

### Learn (25 min)

#### The problem: a second cluster, and a chance to compare
lab-kubeadm needs a GitOps agent too. You could install a second Argo CD, but you'd learn nothing new. Flux is the other widely used GitOps tool, also a CNCF graduated project, and it does the same job in a different style. Using it here means that by Sunday you can say from experience what each is good at.

#### Same thermostat, different design
Argo CD is one product with a UI, built around the **Application**. Flux is a **toolkit**: a few small controllers, each owning one kind of object, and no UI by default. You drive it with the `flux` CLI and `kubectl`.

| Flux controller | Its objects | Job |
|---|---|---|
| `source-controller` | `GitRepository`, `HelmRepository`, `OCIRepository` | fetch things: clone git, download charts, keep the latest copy ready |
| `kustomize-controller` | `Kustomization` | build a path from a source with Kustomize and apply it, on an interval |
| `helm-controller` | `HelmRelease` | install and upgrade Helm charts (as real Helm releases) |
| `notification-controller` | `Alert`, `Provider`, `Receiver` | send events out (chat), receive webhooks in |

Translating from Argo CD: Argo CD's Application does "fetch + render + apply" in one object. Flux splits it: a **source** object says where to fetch from, and a **Kustomization** says "take this path from that source and apply it".

#### Bootstrap: Flux plants its own seed
With Argo CD you installed it by hand and then applied a root. Flux's `flux bootstrap github` does all of that in one command, and goes one step further: Flux ends up **managing itself from git**. It:
1. installs the Flux controllers into namespace `flux-system`;
2. **commits** their manifests to your repo, under the path you give, in a `flux-system/` subfolder;
3. creates a read-only **deploy key** on the repo (like yours for Argo CD) and stores the private half as a Secret;
4. creates two objects, both named `flux-system`: a `GitRepository` pointing at your repo and branch, and a `Kustomization` that applies the bootstrap path from it.

```text What bootstrap leaves behind
GitRepository flux-system  ──fetches──▶  github.com/you/k8s-lab @ main
        ▲
Kustomization flux-system  ──applies──▶  ./clusters/lab-kubeadm/flux
                                            ├─ flux-system/gotk-components.yaml   (Flux itself)
                                            ├─ flux-system/gotk-sync.yaml         (these two objects)
                                            └─ anything else you add here later   (Day 4, Day 5)
```

Because Flux's own manifests are in the path it applies, upgrading Flux later is a commit. And anything you add to `clusters/lab-kubeadm/flux/` is applied automatically, like files in Argo CD's root folder.

#### Why the path is a dedicated folder
Flux applies **everything** in the bootstrap path. If there's no `kustomization.yaml` at the top, it builds one that includes every YAML file it finds, recursively. `clusters/lab-kubeadm/` also holds Istio's Helm values and `install.sh` and KubeVirt's manifests; pointing Flux at it would apply all of that. So the path is `clusters/lab-kubeadm/flux`, a folder that only ever contains Flux objects.

#### The token: needed once, then thrown away
To commit and add a deploy key, bootstrap needs a GitHub **token** with write access. It's used only during bootstrap. Afterwards the cluster keeps only the read-only deploy key. So: make a **fine-grained** token limited to the one repo, use it, then delete it.

#### Interval, not instant
Flux reconciles on an **interval** you set on each object (often 1 to 10 minutes): fetch, build, apply, prune. This makes one object go now, instead of waiting:

```bash
flux reconcile kustomization flux-system --with-source
```

If a new commit fails to build, Flux marks the object `Ready False` with the error and leaves the cluster as it was at the last good commit.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Flux | A GitOps toolkit of small controllers, driven by CLI |
| Source (`GitRepository`) | Where Flux fetches from; keeps the latest revision ready |
| Flux `Kustomization` | "Apply this path from this source, every interval" |
| `flux bootstrap` | Install Flux, commit its manifests and sync objects, so Flux manages itself |
| Fine-grained token | A GitHub token limited to chosen repos and permissions |
| Interval | How often a Flux object reconciles |

### Do
1. **Install the CLI and check the cluster.**
   ```bash
   kubectl config use-context lab-kubeadm
   curl -s https://fluxcd.io/install.sh -o /tmp/flux-install.sh && less /tmp/flux-install.sh
   sudo bash /tmp/flux-install.sh
   flux version --client
   flux check --pre
   ```
   Reading a script before running it with `sudo` is a habit worth keeping: scroll through, see that it downloads a release archive from GitHub and puts the `flux` binary in `/usr/local/bin`, then press `q`. You should see `flux: v2.x.y`, then:
   ```text Expected output, roughly
   ► checking prerequisites
   ✔ Kubernetes 1.3x.y >=1.3x.0-0
   ✔ prerequisites checks passed
   ```
   If the Kubernetes check fails, your cluster is older than this Flux release supports; note both versions and pick an older Flux release. The releases are listed with:
   ```bash
   gh release list -R fluxcd/flux2
   ```

2. **Create a fine-grained token for `k8s-lab` only.** On GitHub: your avatar → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained tokens** → **Generate new token**. Set an expiry of 1 day, **Repository access: Only select repositories** → `k8s-lab`, and these repository permissions:
   - **Contents: Read and write** (to commit Flux's manifests);
   - **Administration: Read and write** (deploy keys live under Administration);
   - Metadata: Read-only (added automatically).

   Copy the token, then put it in this shell only, without it appearing on screen or in your history:
   ```bash
   read -rs GITHUB_TOKEN && export GITHUB_TOKEN
   export GITHUB_USER=$(gh api user -q .login)
   ```
   Paste the token and press Enter; nothing is echoed.

3. **Bootstrap.** Flux commits to `main`, so make sure your branch's work so far is merged (Day 2's pull request did that), then:
   ```bash
   flux bootstrap github --owner=$GITHUB_USER --repository=k8s-lab --branch=main \
     --path=clusters/lab-kubeadm/flux --personal
   flux check
   flux get sources git
   flux get kustomizations
   unset GITHUB_TOKEN
   ```
   You should see a stream of `►` and `✔` lines: connecting to github.com, `committed component manifests to "main"`, `installed components`, `configured deploy key "flux-system-main-flux-system-./clusters/lab-kubeadm/flux"`, `generated sync manifests`, `reconciled sync configuration`, and finally `all components are healthy`. Then roughly:
   ```text Expected output, roughly
   NAME         REVISION              SUSPENDED   READY   MESSAGE
   flux-system  main@sha1:7b2c9e1a    False       True    stored artifact for revision 'main@sha1:7b2c9e1a'

   NAME         REVISION              SUSPENDED   READY   MESSAGE
   flux-system  main@sha1:7b2c9e1a    False       True    Applied revision: main@sha1:7b2c9e1a
   ```
   How to read it: the source fetched commit `7b2c9e1a` (the one bootstrap just made), and the Kustomization applied it. If bootstrap stops with a `403` while adding the deploy key, the token lacks Administration write; with a `403` while pushing, it lacks Contents write. Fix the token and run the same command again: bootstrap is safe to repeat.

4. **Look at what Flux committed.**
   ```bash
   git switch main && git pull
   ls clusters/lab-kubeadm/flux/flux-system/
   head -30 clusters/lab-kubeadm/flux/flux-system/gotk-sync.yaml
   flux tree kustomization flux-system | head -20
   git switch phase-07/week-28-gitops-all && git merge main
   ```
   You should see `gotk-components.yaml` (thousands of lines: every Flux CRD and controller), `gotk-sync.yaml` (the `GitRepository` and `Kustomization` named `flux-system`, with `interval`, `url`, `branch` and `path` that match what you passed) and `kustomization.yaml`. `flux tree` lists everything the `flux-system` Kustomization applied: Flux's own Deployments, CRDs and Namespace. Flux is now managing itself.

5. **Break it on purpose: a bad commit.** On a throwaway branch, add a file with broken YAML to the Flux folder, merge it, and watch:
   ```bash
   git switch -c test/bad-yaml main
   printf 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: oops\n data: {a: b}\n' > clusters/lab-kubeadm/flux/oops.yaml
   git add clusters/lab-kubeadm/flux/oops.yaml && git commit -m "test: broken yaml" && git push -u origin test/bad-yaml
   gh pr create --fill --base main && gh pr merge --merge --delete-branch
   flux reconcile kustomization flux-system --with-source
   flux get kustomizations
   ```
   (`data` is indented by one space, which is invalid.) You should see `flux-system` with `READY False` and a message like `kustomize build failed: ... yaml: line 5: did not find expected key` or `MalformedYAMLError`. Check the cluster:
   ```bash
   flux check
   ```
   It still passes and everything keeps running at the last good commit. Nothing was half-applied. Undo it the GitOps way, with a revert:
   ```bash
   git switch main && git pull
   git log --oneline -2          # HEAD is the merge commit of the bad pull request
   git revert -m 1 --no-edit HEAD   # -m 1: undo what the merge brought in, relative to main
   git push
   flux reconcile kustomization flux-system --with-source
   flux get kustomizations
   git switch phase-07/week-28-gitops-all && git merge main
   ```
   You should see `READY True` with the new revision. (This one time you push the revert straight to `main` to unblock things quickly; write in your notes whether you'd do that on a real team.)

6. **Clean up the token and commit notes.** Delete the token on GitHub (same menu, **Delete**); the cluster doesn't need it any more. Check the deploy key Flux added is read-only; the listing should show `read-only`. Then commit:
   ```bash
   gh repo deploy-key list -R $GITHUB_USER/k8s-lab
   git add notes && git commit -m "notes: flux bootstrap"
   ```

:::details Stuck? What a good bootstrap looks like
`flux check` ends with `all checks passed`. `flux get sources git` shows `flux-system` Ready with a revision on `main`. `flux get kustomizations` shows `flux-system` Ready. The pulled commit adds `gotk-components.yaml`, `gotk-sync.yaml` and `kustomization.yaml` under `clusters/lab-kubeadm/flux/flux-system/`. Listing the pods shows `source-controller`, `kustomize-controller`, `helm-controller` and `notification-controller` Running:
```bash
kubectl -n flux-system get pods
```
:::

### Check yourself

:::details What two objects does `flux bootstrap` create to make Flux manage itself?
A `GitRepository` named `flux-system` (fetches your repo at `main`) and a `Kustomization` named `flux-system` (applies `./clusters/lab-kubeadm/flux` from it, which includes Flux's own manifests).
:::

:::details What happened to the cluster when the repo contained invalid YAML?
Nothing changed. The build failed, the `flux-system` Kustomization went `Ready False` with the error, and the cluster stayed at the last good revision until the revert fixed the repo.
:::

:::details Why is the bootstrap path a dedicated folder?
Flux applies everything in it. `clusters/lab-kubeadm/` also contains Helm values, scripts and other manifests that must not be applied, so Flux gets a folder that only holds Flux objects.
:::

:::details Why can you delete the GitHub token after bootstrap?
It was only needed to commit and add the deploy key. Flux then reads the repo with the read-only deploy key stored in the cluster.
:::

Docs: flux fluxboot fluxcomp

## Day 4: Istio configuration and Bookinfo under Flux
Goal: Let Flux reconcile Bookinfo, the mesh policies and routes, and the Istio telemetry and addons, in dependency order.

:::note
**Outside reading needed today: none.** The Flux `Kustomization` object is explained and annotated on this page.
:::

### Learn (20 min)

#### The problem: mesh config that only you know how to apply
On lab-kubeadm, Bookinfo, its AuthorizationPolicies, its HTTPRoutes and the Istio addons were all applied by you, in an order you remember (the app before the policies that select it, and so on). Today Flux takes that over, and the order has to be written down where Flux can read it.

#### Two things called "Kustomization"
This trips everyone up, so first:
- **`kustomization.yaml`** (`kustomize.config.k8s.io/v1beta1`) is a *file* in a folder: a list of resources and patches for the Kustomize tool. It does nothing on its own.
- A **Flux `Kustomization`** (`kustomize.toolkit.fluxcd.io/v1`) is an *object in the cluster*: "every 10 minutes, take this path from that source, build it (using the folder's `kustomization.yaml` if there is one) and apply the result".

The Flux object points at a folder; the file describes the folder. A Flux Kustomization is the closest thing Flux has to an Argo CD Application.

```yaml A Flux Kustomization, annotated
apiVersion: kustomize.toolkit.fluxcd.io/v1
kind: Kustomization
metadata:
  name: bookinfo-routing
  namespace: flux-system          # Flux objects live in flux-system
spec:
  dependsOn:
    - name: bookinfo              # don't apply until the "bookinfo" Kustomization is Ready
  interval: 10m                   # reconcile (fetch, build, apply, correct drift) every 10 minutes
  path: ./apps/bookinfo/routing   # folder in the source, relative to the repo root
  prune: true                     # delete objects that were removed from this folder
  sourceRef:
    kind: GitRepository
    name: flux-system             # the repo bootstrap set up
```

#### Order: `dependsOn` and "Ready"
Bookinfo's routes and policies refer to Bookinfo's Services and pods, so they should come after Bookinfo itself. Flux orders whole Kustomizations with **`dependsOn`**: a Kustomization waits until each one it depends on is **Ready**.

What does "Ready" mean? By default, Ready means "the last apply succeeded". It doesn't mean the pods are actually running. To make it mean more:
- **`wait: true`** makes Flux wait until everything it applied is healthy (Deployments rolled out, and so on) before declaring Ready.
- **`healthChecks`** lists specific objects to wait for instead.

So `bookinfo` gets `wait: true`, and the routes and policies `dependsOn` it.

```text The order you're writing
istio-addons        (no dependencies: Prometheus, Kiali, Telemetry)
bookinfo            wait: true   → Ready only when all Bookinfo Deployments are rolled out
  ├─ bookinfo-policies   dependsOn: bookinfo
  └─ bookinfo-routing    dependsOn: bookinfo
```

Even then, Ready is Flux's verdict on its own job ("I applied it and it's healthy"), not a promise that your traffic split does what you wanted. An HTTPRoute pointing at the wrong parent is perfectly valid YAML, applies fine, and is Ready. You'll do exactly that in step 5.

#### Drift: Flux corrects on its interval
Argo CD's self-heal watches objects and reacts in seconds. Flux re-applies on each **interval**: if someone deletes an HTTPRoute by hand, it comes back at the next reconcile, up to 10 minutes later with `interval: 10m`, or at once with `flux reconcile`. Both end in the same place; the timing differs.

Like Argo CD, Flux only prunes what it manages: it labels every object it applies with `kustomize.toolkit.fluxcd.io/name` and `.../namespace`, and only deletes labelled objects that disappeared from git.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Flux `Kustomization` | In-cluster object: apply this path from this source every interval |
| `kustomization.yaml` | A file listing a folder's resources for the Kustomize tool |
| `dependsOn` | Wait for other Flux Kustomizations to be Ready first |
| Ready | Flux's verdict: last reconcile succeeded (and, with `wait`, is healthy) |
| `wait: true` | Ready only once everything applied is healthy |

### Do
1. **Write the Flux Kustomizations.** Create `clusters/lab-kubeadm/flux/istio-config.yaml` with four objects, all from the `flux-system` GitRepository, interval `10m`, `prune: true`:
   - `istio-addons`: path `./clusters/lab-kubeadm/istio/addons` (week 20's addons plus the Telemetry file: move it in with `git mv clusters/lab-kubeadm/istio/telemetry.yaml clusters/lab-kubeadm/istio/addons/` and list it in that folder's `kustomization.yaml`);
   - `bookinfo`: path `./apps/bookinfo/overlays/lab-kubeadm`, `wait: true`, `timeout: 5m`;
   - `bookinfo-policies`: path `./apps/bookinfo/policies`, `dependsOn: bookinfo`;
   - `bookinfo-routing`: path `./apps/bookinfo/routing`, `dependsOn: bookinfo`.

   The full file is in the reference solution.

2. **Make each path build on its own, and give each folder one owner.**
   ```bash
   for p in clusters/lab-kubeadm/istio/addons apps/bookinfo/overlays/lab-kubeadm apps/bookinfo/policies apps/bookinfo/routing; do
     echo "== $p"; ls $p/kustomization.yaml && kubectl kustomize $p | grep -c '^kind:'
   done
   grep -rn 'kubectl apply' clusters/lab-kubeadm/istio/*.sh drills/istio/ 2>/dev/null | head
   ```
   You should see each folder has a `kustomization.yaml` and builds (a count for each). Flux would generate one if missing, but an explicit file is clearer and lets you test locally. The `grep` shows any script that still applies these folders by hand, such as the two lines week 20 added to the end of `install.sh` for the Telemetry file and the addons: change those scripts so they only *test* (or remove the apply lines), and note it in `notes/ownership.md`. Otherwise you and Flux both own them.

   One more double owner: week 17 added `../../policies` to the Bookinfo overlay, so `bookinfo` would apply the policies as well as `bookinfo-policies`. Remove that line from `apps/bookinfo/overlays/lab-kubeadm/kustomization.yaml`, and check the overlay no longer renders any policies (this should print `0`):
   ```bash
   kubectl kustomize apps/bookinfo/overlays/lab-kubeadm | grep -c 'kind: AuthorizationPolicy'
   ```

3. **Merge and watch Flux adopt the running objects.**
   ```bash
   git add clusters/lab-kubeadm apps/bookinfo drills && git commit -m "feat: bookinfo and istio config under flux"
   git push && gh pr create --fill --base main && gh pr merge --merge
   flux reconcile source git flux-system
   flux get kustomizations --watch
   ```
   You should see the four new names appear. `istio-addons` and `bookinfo` reconcile first; `bookinfo-policies` and `bookinfo-routing` show a message like `dependency 'flux-system/bookinfo' is not ready` until `bookinfo` is Ready, then apply. All end `READY True` with `Applied revision: main@sha1:...`. `Ctrl+C`. Then:
   ```bash
   flux tree kustomization bookinfo
   drills/istio/matrix.sh
   ```
   `flux tree` lists every object Flux now manages for Bookinfo. `matrix.sh` should print the same matrix as at the end of week 21: adoption changed ownership, not behaviour. (Skip `split.sh`: as in week 21, the week 17 policies block its direct calls to `reviews`.) Pods weren't restarted (`kubectl get pods` ages unchanged).

4. **Test drift and correction.**
   ```bash
   kubectl get httproute -A
   kubectl -n default delete httproute reviews      # use the namespace your Bookinfo runs in
   kubectl -n default get httproute reviews
   flux reconcile kustomization bookinfo-routing
   kubectl -n default get httproute reviews
   ```
   You should see `NotFound` after the delete, then the route back after the reconcile. Without the manual reconcile it would have come back at the next 10-minute interval. Now change a weight in `apps/bookinfo/routing/reviews-canary.yaml` through a pull request, **don't** run reconcile, and time how long until the cluster has the new weights (`Ctrl+C` once they change):
   ```bash
   while sleep 15; do echo "$(date +%T) $(kubectl -n default get httproute reviews -o jsonpath='{.spec.rules[*].backendRefs[*].weight}')"; done
   ```
   Expect up to a minute for the source to notice the commit (the `flux-system` GitRepository interval), plus up to 10 minutes for `bookinfo-routing`. Write both times in `notes/week-28.md`.

5. **Break it on purpose: a valid mistake.** Reintroduce week 21's `wronghost` fault, a `parentRefs` name missing its `s`, but this time on the canary itself and through git. First measure what the canary does now, with week 21's gateway script (`split.sh` is still blocked by the policies):
   ```bash
   drills/istio/split-gw.sh 30
   ```
   You should see only no stars (v1) and red stars (v3), in roughly the weights you set in step 4: the canary never sends anything to `reviews-v2`, so **black stars are your alarm**. Now, in `apps/bookinfo/routing/reviews-canary.yaml`, change the `parentRefs` name from `reviews` to `review`. Pull request, merge, reconcile:
   ```bash
   flux reconcile kustomization bookinfo-routing --with-source
   flux get kustomizations bookinfo-routing
   istioctl analyze -A
   drills/istio/split-gw.sh 30
   ```
   You should see `READY True` (it applied fine: it's valid YAML), and black stars on about a third of the pages: with the route attached to nothing, the `reviews` Service spreads requests over all three versions. As in week 21, the evidence for *why* is the route's status, which shows the parent `review` not `Accepted` (or no status at all); `istioctl analyze` may also report the missing parent, depending on your Istio version:
   ```bash
   kubectl -n default get httproute reviews -o jsonpath='{range .status.parents[*]}{.parentRef.name}: {range .conditions[*]}{.type}={.status} {end}{"\n"}{end}'
   ```
   The canary silently stops applying, exactly as in week 21. Fix it with a revert of the merge, through a pull request (put the merge commit's hash in place of `<merge-sha>`):
   ```bash
   git fetch && git log --oneline -3 origin/main    # find the merge commit of the bad pull request
   git revert -m 1 --no-edit <merge-sha>            # on your week branch
   git push && gh pr create --fill --base main && gh pr merge --merge
   flux reconcile kustomization bookinfo-routing --with-source
   ```
   Then run the same status command and `drills/istio/split-gw.sh 30` again: you should see `reviews: Accepted=True ResolvedRefs=True` and no black stars, back to step 4's weights.

   The lesson: **GitOps rolls out mistakes as reliably as fixes.** Ready means "applied", not "correct". Next week adds checks that run before merge.

6. **Commit.**
   ```bash
   git add . && git commit -m "notes: flux drift timings and wronghost"
   ```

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
`prune: true` on `bookinfo` means removing the overlay folder from git deletes Bookinfo. For an app that's what you want; for anything holding data, think twice.
:::

### Check yourself

:::details What's the difference between a Flux `Kustomization` and a `kustomization.yaml`?
The file is a recipe in a folder for the Kustomize tool. The Flux object lives in the cluster and tells kustomize-controller to build that folder from a source and apply it on an interval, with options like prune and dependsOn.
:::

:::details How long did Flux take to undo a manual deletion without `flux reconcile`, and why?
Up to the Kustomization's interval (10 minutes here). Flux corrects drift when it re-applies on its interval; it doesn't watch the objects for changes the way Argo CD's self-heal does.
:::

:::details Why did GitOps roll out the `wronghost` mistake, and what would have stopped it?
The route was valid YAML, so it built and applied, and Flux reported Ready, even though it attached to nothing and traffic spread across every version. GitOps faithfully applies whatever is merged. A check before merge (`istioctl analyze` or a schema and policy check in CI on the pull request) would have caught it.
:::

:::details What does `dependsOn` wait for, and what makes that meaningful?
For the named Kustomizations to be Ready. With `wait: true` on `bookinfo`, Ready means its Deployments are actually rolled out, so routes and policies arrive after the workloads exist.
:::

Docs: fluxks kust analyze

## Day 5: The shared app on both clusters, and Flux with Helm
Goal: Deploy `apps/web` to lab-kubeadm with Flux and to lab-k3s with Argo CD, manage a Helm chart with Flux, and compare the two tools.

:::note
**Outside reading needed today: none.** The two Flux Helm objects are annotated on this page, and the chart version comes from `helm search` as on week 27's Day 4.
:::

### Learn (20 min)

#### The problem: one change, two clusters, two tools
`apps/web/base` is now used by both clusters. A change there should reach both, each with its own overlay applied, through whichever tool owns that cluster. Today you prove it does, add a Helm chart on the Flux side, and practise the one thing every team eventually needs: a quick manual change in an emergency without the tool undoing it.

#### Helm, the Flux way
Flux splits Helm the same way it splits everything: a source, and a thing that uses it.
- A **`HelmRepository`** (`source.toolkit.fluxcd.io/v1`) is the chart shop: "fetch the index from this URL every hour".
- A **`HelmRelease`** (`helm.toolkit.fluxcd.io/v2`) is the order: "install chart `podinfo`, version X, from that shop, with these values, into namespace `demo`, and keep it that way".

The big difference from Argo CD: helm-controller really runs Helm, so there **is** a Helm release. `helm list` shows it, `helm history` shows its revisions, and Helm's own upgrade, test and rollback machinery is used. Argo CD only renders with `helm template` and applies the YAML itself.

```yaml clusters/lab-kubeadm/flux/podinfo.yaml, annotated (part)
apiVersion: source.toolkit.fluxcd.io/v1
kind: HelmRepository
metadata:
  name: podinfo
  namespace: flux-system
spec:
  interval: 1h                                  # re-read the chart index hourly
  url: https://stefanprodan.github.io/podinfo
---
apiVersion: helm.toolkit.fluxcd.io/v2
kind: HelmRelease
metadata:
  name: podinfo
  namespace: demo                               # the release lives here (namespace must exist)
spec:
  interval: 10m                                 # check and correct every 10 minutes
  chart:
    spec:
      chart: podinfo
      version: 6.x.y                            # pinned chart version
      sourceRef:
        kind: HelmRepository
        name: podinfo
        namespace: flux-system                  # the source lives in another namespace
  values:                                       # inline values (or valuesFrom a ConfigMap)
    ui:
      message: Hello from lab-kubeadm via Flux
```

#### Pausing the thermostat in an emergency
Sometimes you must change something by hand now (scale up during an incident) and fix git afterwards. If the GitOps tool is still running, it undoes your change. Both tools have a pause.

**Flux** sets `spec.suspend: true` on that one object, and stops reconciling it. Resuming restarts it, and the next reconcile puts git's state back:

```bash
flux suspend kustomization web
flux resume kustomization web
```

Flux applies with server-side apply and only owns the fields it wrote, so the `suspend` field you set isn't reverted by the parent `flux-system` Kustomization.

**Argo CD** pauses by turning off automated sync for the Application:

```bash
argocd app set web --sync-policy none
```

But `web` is a child of `root`, and the root's self-heal compares the Application object with git: it will put `automated` straight back. So in Argo CD you pause the **root first**, then the child. That's a real difference worth writing down.

#### The translation table
By now you can line the tools up:

| Idea | Argo CD | Flux |
|---|---|---|
| Where to fetch from | inside the Application (`source`) | `GitRepository`, `HelmRepository` |
| What to apply | `Application` | `Kustomization` |
| Helm | `Application` with a chart source; no Helm release | `HelmRelease`; real Helm release |
| Order | sync waves | `dependsOn` |
| Drift correction | self-heal, within seconds | on each interval |
| Pause | disable automated sync (parent first) | `flux suspend` |
| UI | built in | none by default (CLI) |

#### Words you just met

| Word | Plain meaning |
|---|---|
| `HelmRepository` | Flux source: a Helm chart repository |
| `HelmRelease` | Flux object: install and keep a chart release with given values |
| helm-controller | The Flux controller that runs Helm for HelmReleases |
| Suspend / resume | Pause / restart reconciliation of one Flux object |

### Do
1. **Deploy `web` to lab-kubeadm with Flux.** Write `clusters/lab-kubeadm/flux/web.yaml`: a Flux Kustomization `web` for `./apps/web/overlays/lab-kubeadm`, interval `10m`, `prune: true`, `wait: true`, no `targetNamespace` (the overlay sets the namespace). The overlay's `namespace.yaml` from Day 1 gives Flux the `web` Namespace to own. Merge through a pull request, then:
   ```bash
   kubectl config use-context lab-kubeadm
   flux reconcile source git flux-system && flux get kustomizations web
   kubectl -n web get gateway,httproute,pods
   GW=$(kubectl -n web get gateway web -o jsonpath='{.status.addresses[0].value}'); echo $GW
   curl -s -H 'Host: web.lab.test' http://$GW/ | head -5
   ```
   You should see `web` `READY True`, a Gateway `web` with `PROGRAMMED True` and an address from the MetalLB pool (for example `192.168.122.201`), the HTTPRoute, one pod, and your lab-kubeadm page message from curl. If the Gateway has no address, check the Services: Istio creates a LoadBalancer Service `web-istio` for it, which MetalLB must fill:
   ```bash
   kubectl -n web get svc
   ```

2. **Manage podinfo with a Flux HelmRelease.** Pick the chart version (use the top `CHART VERSION`; if the repo isn't known on this host, add it first as in week 2):
   ```bash
   helm search repo podinfo/podinfo --versions | head -3
   ```
   Then write `clusters/lab-kubeadm/flux/podinfo.yaml` with a `Namespace` `demo`, the HelmRepository and the HelmRelease (annotated above; full file in the reference solution), with a `ui.message` different from lab-k3s. Merge and check:
   ```bash
   flux reconcile source git flux-system
   flux get sources helm -A
   flux get helmreleases -A
   helm -n demo list
   ```
   You should see the HelmRepository `READY True` with a `stored artifact` message, the HelmRelease `READY True` with `Helm install succeeded for release demo/podinfo.v1 with chart podinfo@6.x.y`, and **a real release** in `helm list` (`podinfo`, `REVISION 1`, `STATUS deployed`). Compare with lab-k3s, where `helm -n demo list` is empty.

3. **One pull request, two clusters.** Make one change in `apps/web/base`, for example add a label `team: lab` to the Deployment's pod template, through a single pull request. After merging:
   ```bash
   argocd --kube-context lab-k3s app get web --refresh | head -8   # lab-k3s, via Argo CD
   flux --context lab-kubeadm reconcile kustomization web --with-source
   kubectl --context lab-k3s -n web get pods --show-labels | head -3
   kubectl --context lab-kubeadm -n web get pods --show-labels | head -3
   ```
   You should see the new label on pods on both clusters, with the rest of each cluster's settings (replica count, message) unchanged. Without the manual nudges, Argo CD would have picked it up within about 3 minutes and Flux within its intervals.

4. **Practise an emergency change.** Flux first:
   ```bash
   kubectl config use-context lab-kubeadm
   flux suspend kustomization web
   kubectl -n web scale deploy/web --replicas=3
   flux reconcile kustomization web 2>&1 | tail -1; kubectl -n web get deploy web
   flux resume kustomization web
   kubectl -n web get deploy web
   ```
   You should see `suspending kustomization web`, the Deployment at `3/3`, a refusal from reconcile (it's suspended), and after `resume` (which also reconciles) back to `1/1`. Then Argo CD on lab-k3s, in the right order:
   ```bash
   kubectl config use-context lab-k3s
   argocd app set root --sync-policy none
   argocd app set web --sync-policy none
   kubectl -n web scale deploy/web --replicas=1 && sleep 20 && kubectl -n web get deploy web
   argocd app set root --sync-policy automated --self-heal --auto-prune
   ```
   You should see the manual scale stay while both are paused. Turning the root back on restores `web`'s automated policy from git, and `web` then puts its replicas back. Try it the wrong way round once (pause only `web`) and watch the root undo your pause within seconds. Write both procedures in `notes/argo-vs-flux.md`.

5. **Break it on purpose: a chart version that doesn't exist.** Set the HelmRelease `version` to `0.0.99`, merge, and look:
   ```bash
   kubectl config use-context lab-kubeadm
   flux reconcile helmrelease podinfo -n demo --with-source
   flux get helmreleases -A
   kubectl -n demo describe helmrelease podinfo | tail -15
   ```
   You should see `READY False` and a message like `invalid chart reference: ... no 'podinfo' chart with version matching '0.0.99' found`. The running release is untouched (`helm -n demo list` still shows the old revision). Revert the change through a pull request.

6. **Compare and commit.** Write `notes/argo-vs-flux.md`: UI, drift timing, Helm handling, how each orders things, how each pauses, bootstrap, and which you preferred and why. Use the translation table from Learn as a start. Then:
   ```bash
   git add . && git commit -m "feat: web and podinfo on lab-kubeadm via flux"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml clusters/lab-kubeadm/flux/web.yaml
apiVersion: kustomize.toolkit.fluxcd.io/v1
kind: Kustomization
metadata:
  name: web
  namespace: flux-system
spec:
  interval: 10m
  path: ./apps/web/overlays/lab-kubeadm
  prune: true
  wait: true
  timeout: 5m
  sourceRef:
    kind: GitRepository
    name: flux-system
```
```yaml clusters/lab-kubeadm/flux/podinfo.yaml
apiVersion: v1
kind: Namespace
metadata:
  name: demo
---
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
      version: 6.x.y         # the version helm search showed you
      sourceRef:
        kind: HelmRepository
        name: podinfo
        namespace: flux-system
  values:
    replicaCount: 1
    ui:
      message: Hello from lab-kubeadm via Flux
```
:::

### Check yourself

:::details Why does `helm list` show podinfo on lab-kubeadm but not on lab-k3s?
Flux's helm-controller installs the chart with Helm, which records a release. Argo CD renders the chart with `helm template` and applies the YAML itself, so no release is recorded.
:::

:::details How do you make a temporary manual change with each tool without it being reverted?
Flux: suspend the Kustomization, make the change, then resume it:

```bash
flux suspend kustomization web
flux resume kustomization web
```

Argo CD: turn off automated sync on the parent (root) first, then on the child Application, make the change, then turn the root back on (which restores the child from git).
:::

:::details After one pull request to `apps/web/base`, what differed between the two clusters, and why?
Only what the overlays set: replica count, page message, and Ingress versus Gateway. The base change (the new label) reached both, because each overlay builds on the same base.
:::

:::details Why did pausing only `web` in Argo CD not last?
`web` is itself an object managed by `root` with self-heal on. Changing its sync policy made it differ from git, so the root put it back within seconds.
:::

Docs: fluxhelm fluxks argo

## Day 6 (weekend): Prove both clusters follow git
Goal: Check that nothing on either cluster is managed by hand any more except what `notes/ownership.md` says, then merge. Allow about 3 hours.

:::note
**Outside reading needed today: none.** This is an audit of the week's work. Each step reminds you of the idea it relies on, and worked answers are in the hidden boxes.
:::

### Learn (10 min)

#### The problem: drift you don't know about
A rebuild from git only recreates what's in git. Anything still running that you created by hand in an earlier phase (a test Deployment, a ConfigMap from a break-it exercise, a Service from `virtctl expose`) will silently be missing after a rebuild, and you'll only find out when something breaks. So before you trust the repo, you take an inventory: list everything in each cluster and find the objects no tool owns.

#### How you tell who owns an object: the stickers
Both tools leave a sticker on everything they apply:

| Tool | Sticker |
|---|---|
| Argo CD (v3, default) | annotation `argocd.argoproj.io/tracking-id` |
| Argo CD (older default, or if configured) | label `app.kubernetes.io/instance` |
| Flux, Kustomization | labels `kustomize.toolkit.fluxcd.io/name` and `.../namespace` |
| Flux, HelmRelease | labels `helm.toolkit.fluxcd.io/name` and `.../namespace` |

An object with no sticker was made by something else: Kubernetes itself, K3s, an operator (a launcher pod, a PVC that CDI made), a Helm install by a script, or you by hand. The audit sorts those into three piles:
- **system**: made by the platform or a controller, leave it (kube-system, the GitOps tools themselves, children like ReplicaSets and launcher pods);
- **adopt**: it should exist, so put its manifest in git under the right owner;
- **delete**: leftovers.

#### The phase 7 gate, ahead of time
*"Both clusters come back from the repo with one documented procedure, and a `git revert` rolls back a bad change."* Week 30 does the full rebuild. This weekend makes sure it *can* work: everything is owned, and the procedure is written.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Inventory | A list of every object in a cluster, to compare with git |
| Tracking annotation / label | The sticker a GitOps tool puts on objects it manages |
| Unmanaged object | An object no GitOps tool tracks; manual or system-made |

### Do
1. **Inventory lab-k3s.** List top-level workloads and VMs that carry no Argo CD sticker:
   ```bash
   kubectl config use-context lab-k3s
   kubectl get deploy,sts,ds,vm -A -o json | jq -r '.items[]
     | select(.metadata.labels["app.kubernetes.io/instance"] == null
          and .metadata.annotations["argocd.argoproj.io/tracking-id"] == null)
     | "\(.metadata.namespace)/\(.kind)/\(.metadata.name)"' | sort
   ```
   You should see something like:
   ```text Expected output, roughly
   argocd/Deployment/argocd-server
   argocd/StatefulSet/argocd-application-controller
   ...
   kube-system/Deployment/coredns
   kube-system/Deployment/traefik
   kube-system/DaemonSet/svclb-traefik-...
   ```
   Classify every line in a table in `notes/week-28.md`: system (K3s, Argo CD itself), adopt, or delete. Anything in `web`, `shop`, `demo`, `db` or `vms` here is a surprise: find out where it came from. Then repeat with `svc,cm,ingress,netpol` instead of `deploy,sts,ds,vm` for the app namespaces only (`-n vms` and so on), because those are where hand-made leftovers usually hide. Ignore `kube-root-ca.crt` ConfigMaps; Kubernetes puts one in every namespace.

2. **Inventory lab-kubeadm** the same way, with Flux's stickers:
   ```bash
   kubectl config use-context lab-kubeadm
   kubectl get deploy,sts,ds,vm -A -o json | jq -r '.items[]
     | select(.metadata.labels["kustomize.toolkit.fluxcd.io/name"] == null
          and .metadata.labels["helm.toolkit.fluxcd.io/name"] == null)
     | "\(.metadata.namespace)/\(.kind)/\(.metadata.name)"' | sort
   ```
   Expect `kube-system` (CoreDNS, the NFS CSI driver), `calico-system` and `tigera-operator` (Calico), `istio-system` (Istio's charts, owned by `install.sh`), `metallb-system`, `kubevirt` and `cdi` (owned by scripts), and `vms/VirtualMachine/mig1` (its manifest is in `clusters/lab-kubeadm/vms/` but nothing applies it automatically). `flux-system`'s own controllers don't appear: they carry the label, because Flux manages itself. Classify each line.

3. **Act on the piles.** For each "adopt" item, move its manifest into the right folder so its owner applies it (for `mig1`, either a Flux Kustomization for `./clusters/lab-kubeadm/vms`, or keep it script-owned and say so). For each "delete" item, delete it and note it. Update `notes/ownership.md` so every non-system line from steps 1 and 2 has an owner. Merge through a pull request.

4. **Draft the rebuild procedure** in `notes/rebuild.md`, one section per cluster, in order:
   - build the cluster (your scripts from earlier phases);
   - infrastructure by script (lab-kubeadm: Calico, MetalLB, NFS CSI, Istio `install.sh`, KubeVirt `install.sh`);
   - the GitOps tool (lab-k3s: Argo CD install, repo key, root; lab-kubeadm: `flux bootstrap`, which needs a new short-lived token);
   - manual Secrets (repo key, `db-secret`, `notes-db`, `rocky1-userdata`, `rocky1-tls`), marked "until week 29";
   - checks that prove it worked (`argocd app list`, `flux get kustomizations`, the drill scripts).

5. **Break it on purpose: a stray object.**
   ```bash
   kubectl --context lab-kubeadm -n web create configmap stray --from-literal=a=b
   kubectl --context lab-kubeadm -n web get cm -o json | jq -r '.items[]
     | select(.metadata.labels["kustomize.toolkit.fluxcd.io/name"] == null) | .metadata.name'
   ```
   You should see `kube-root-ca.crt` and `stray`. `stray` is invisible to Flux: it's not in git, so Flux doesn't prune it (Flux only deletes objects it labelled), and it would silently vanish in a rebuild. That's exactly what the inventory is for. Delete it:
   ```bash
   kubectl --context lab-kubeadm -n web delete configmap stray
   ```

6. **Commit, push, open a pull request and merge.**
   ```bash
   git add . && git commit -m "notes: week 28 everything under gitops" && git push -u origin phase-07/week-28-gitops-all
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```
   After the merge, check both tools are happy:
   ```bash
   argocd --kube-context lab-k3s app list
   flux --context lab-kubeadm get kustomizations
   ```
   The first should show everything `Synced`/`Healthy`, and the second everything `READY True`.

:::details Stuck? Reference classification
| Object | Class | Action |
|---|---|---|
| `kube-system`, `argocd`, `flux-system`, `istio-system`, `metallb-system` workloads | system or script-owned | leave; list script owners in `notes/ownership.md` |
| `kubevirt`, `cdi` on lab-kubeadm | script-owned | leave; `install.sh` from week 26 |
| a Deployment with no sticker in an app namespace | adopt | move its manifest into that app's overlay |
| `vms/mig1` on lab-kubeadm | adopt or script-owned | add a Flux Kustomization, or document it |
| leftover test objects from earlier phases | delete | `kubectl delete` and note it |
:::

### Check yourself

:::details Which objects on each cluster are still managed by hand, and is each one in your ownership notes?
Your own list. Typically: the GitOps installs and seeds, script-installed infrastructure (Istio charts, MetalLB, NFS CSI, KubeVirt and CDI on lab-kubeadm), and Secrets. Each must have a line in `notes/ownership.md`.
:::

:::details Which secrets does the rebuild still need you to create by hand?
The Argo CD repo key (and Flux's bootstrap token, which creates its own deploy key), `db-secret`, `notes-db`, `rocky1-userdata` (made by `apps/vms/rocky1/apply.sh`) and `rocky1-tls`. Week 29 puts encrypted versions in git.
:::

:::details What would happen if both tools were pointed at the same folder?
Each would apply its own version and label the objects as its own. Every difference in rendering or settings would be "drift" to the other, so they'd keep overwriting each other forever, and a prune by one could delete what the other just applied.
:::

:::details Why didn't Flux delete the stray ConfigMap?
Flux only prunes objects carrying its labels that have been removed from git. The stray was never in git and has no Flux label, so Flux doesn't know it exists.
:::

Docs: flux argo ogo

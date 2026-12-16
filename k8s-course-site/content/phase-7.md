---
phase: 7
name: GitOps
weeks: Weeks 27 to 30
span: 4
cluster: both clusters
title: Make git the source of truth and rebuild everything from it
art: p7
cka: no
links: argo flux ogo cgoa
---
Make git the source of truth, so a tool running in each cluster keeps it matching the repo and you can rebuild everything from scratch.

## Intro
Start with Argo CD, because its UI shows what is happening while you learn, then try Flux for comparison. Both watch a git repo and apply what's in it. The CNCF Certified GitOps Associate exam is optional.

## Concepts: What you need to understand

### The GitOps principles
Desired state is declarative, versioned in git, pulled by an agent in the cluster (not pushed by CI), and continuously reconciled. Nobody runs `kubectl apply` by hand any more.
Docs: ogo

### Argo CD Applications
An `Application` points at a repo path and a destination cluster and namespace. Argo CD shows it as Synced or OutOfSync and Healthy or Degraded.
Docs: argo

### Self-heal and prune
`selfHeal` reverts manual drift; `prune` deletes objects you removed from git. Together they make the repo the only lever.
Docs: auto

### App of apps and ApplicationSets
One root Application whose folder contains more Applications bootstraps a whole cluster. ApplicationSets generate Applications from a template, for example one per cluster overlay.
Docs: boot appset

### Flux for comparison
Flux uses a `GitRepository` source plus `Kustomization` and `HelmRelease` objects, driven from the CLI rather than a UI.
Docs: flux

### Secrets in git, safely
SOPS with age encrypts values in place and the cluster decrypts them; Sealed Secrets encrypts to a controller's public key. Either way, plain secrets still never touch the repo.
Docs: sops age sealed

### Rollback is a commit
A bad change is undone with `git revert` and the agent syncs the fix. Validation in a pre-commit hook or CI (kubeconform, `kubectl --dry-run`) stops most bad commits earlier.
Docs: kubeconform grevert

### How to learn this phase
- **Mental model:** git is the only input, an agent in the cluster is the only writer, and a rebuild is the test.
- **Inspect:** `argocd app list`, `argocd app diff <app>`, `flux get kustomizations`, `kubeconform -strict`.
- **Recall:** each week, write the bootstrap steps from memory before opening your procedure.
- **Log:** every improvised step in `notes/mistakes.md`, then fix the README.

## Commands: Commands and manifests

```bash Install Argo CD
kubectl create namespace argocd
kubectl apply -n argocd --server-side --force-conflicts \
  -f https://raw.githubusercontent.com/argoproj/argo-cd/<pinned-version>/manifests/install.yaml   # pin a release tag, not stable
kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}' | base64 -d
kubectl -n argocd port-forward svc/argocd-server 8080:443
```

```yaml An Application with self-heal
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata: {name: web, namespace: argocd}
spec:
  project: default
  source:
    repoURL: git@github.com:you/k8s-lab.git
    targetRevision: main
    path: apps/web/overlays/lab-k3s
  destination:
    server: https://kubernetes.default.svc
    namespace: web
  syncPolicy:
    automated: {prune: true, selfHeal: true}
    syncOptions: [CreateNamespace=true]
```

```bash SOPS and age
age-keygen -o ~/.config/sops/age/keys.txt

# .sops.yaml at the repo root
creation_rules:
  - path_regex: .*secret.*\.yaml$
    encrypted_regex: ^(data|stringData)$
    age: age1yourpublickey...

sops --encrypt --in-place apps/db/overlays/lab-k3s/db-secret.yaml
git add apps/db && git commit -m "feat: encrypted db secret"
```

```bash Validate before merge, roll back after
kubectl kustomize apps/web/overlays/lab-k3s | kubeconform -strict -summary -ignore-missing-schemas
kubectl apply -k apps/web/overlays/lab-k3s --dry-run=server

git log --oneline -3
git revert <bad-sha> && git push       # Argo CD syncs the rollback
```

## Gate: Full rebuild from git
Both clusters come back from the repo with one documented procedure, and a `git revert` rolls back a bad change. Tag `phase-07-complete` and write up the whole procedure in the README: that is your portfolio piece.

## Quiz: Check yourself
1. With selfHeal on, you kubectl delete a managed Deployment. What happens?
   - [x] Argo CD recreates it from git
   - [ ] It stays deleted
   - [ ] Argo CD deletes the repo folder
   - [ ] The Application is removed
   Why: Self-heal treats any drift from git as something to correct.
2. What does prune do?
   - [x] Deletes cluster objects that were removed from git
   - [ ] Shrinks images
   - [ ] Removes old git commits
   - [ ] Deletes failed Pods
   Why: Without prune, objects you delete from the repo linger in the cluster.
3. In GitOps, who applies changes to the cluster?
   - [x] An agent in the cluster pulling from git
   - [ ] You, with kubectl apply
   - [ ] The CI server pushing with admin credentials
   - [ ] The container registry
   Why: Pull-based reconciliation keeps cluster credentials inside the cluster.
4. How do secrets go into the repo in phase 7?
   - [x] Encrypted with SOPS/age or Sealed Secrets
   - [ ] Base64-encoded in a Secret
   - [ ] In a private branch
   - [ ] They never do
   Why: Base64 is encoding, not encryption. SOPS or Sealed Secrets keeps the repo safe to share.

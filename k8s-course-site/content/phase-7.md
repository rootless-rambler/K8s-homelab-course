---
phase: 7
name: GitOps
weeks: Weeks 27 to 30
span: 4
cluster: lab-k3s and lab-kubeadm
title: Make git the source of truth and rebuild everything from it
art: p7
cka: no
links: argo flux ogo cgoa
---
Make git the source of truth, so a tool running in each cluster keeps it matching the repo and you can rebuild everything from scratch.

## Intro
Start with Argo CD, because its UI shows what is happening while you learn, then try Flux for comparison. Both watch a git repo and apply what's in it. The mental model for the whole phase: git is the only input, an agent in the cluster is the only writer, and a rebuild from scratch is the test. The CNCF Certified GitOps Associate exam is optional.

## Concepts: What you need to understand

### The GitOps principles
GitOps means git is the single source of truth. Desired state is declarative and stored in git, an agent inside the cluster pulls it (CI does not push it in), and the agent keeps reconciling reality towards it. Nobody runs `kubectl apply` by hand any more. Think of a thermostat set from a shared notice board.

**Taught in:** [Week 27, Day 1](#week-27)

Docs: ogo

### Argo CD Applications
An Argo CD `Application` is a pointer: this repo path should be deployed to that cluster and namespace. Argo CD then shows whether it is Synced or OutOfSync (does the cluster match git?) and Healthy or Degraded (is it working?).

**Taught in:** [Week 27, Day 2](#week-27), [Week 27, Day 4](#week-27)

Docs: argo

### Self-heal and prune
These are two switches on automated sync. `selfHeal` puts things back when someone changes the cluster by hand, and `prune` deletes cluster objects you have removed from git. With both on, the repo is the only way to change anything.

**Taught in:** [Week 27, Day 3](#week-27)

Docs: auto

### App of apps and ApplicationSets
Writing every Application by hand does not scale. In the app-of-apps pattern, one root Application points at a folder full of other Applications, so a single apply bootstraps a whole cluster. ApplicationSets go further and generate Applications from a template, for example one per cluster overlay.

**Taught in:** [Week 27, Day 5](#week-27), [Week 27, Day 6](#week-27)

Docs: boot appset

### Flux for comparison
Flux is the other major GitOps tool. It does the same job in different words: a `GitRepository` source says where to pull from, and `Kustomization` and `HelmRelease` objects say what to apply. It is driven from the CLI rather than a UI.

**Taught in:** [Week 28, Day 3](#week-28), [Week 28, Day 4](#week-28), [Week 28, Day 5](#week-28)

Docs: flux

### Secrets in git, safely
GitOps wants everything in git, but plain secrets must never be there. The fix is to commit a locked box. SOPS with age encrypts the values inside a file and the cluster decrypts them; Sealed Secrets encrypts to a controller's public key so only that controller can open it.

**Taught in:** [Week 29, Day 1](#week-29), [Week 29, Day 2](#week-29), [Week 29, Day 3](#week-29)

Docs: sops age sealed

### Rollback is a commit
Undoing a bad change means `git revert`, which adds a new commit that cancels the old one while keeping history, and the agent syncs the fix. Checks in a pre-commit hook or CI (kubeconform, `kubectl --dry-run`) catch most bad commits before they ever merge.

**Taught in:** [Week 29, Day 4](#week-29), [Week 29, Day 5](#week-29), [Week 30, Day 4](#week-30)

Docs: kubeconform grevert

## Commands: Commands and manifests

```bash Install Argo CD
kubectl create namespace argocd
kubectl apply -n argocd --server-side --force-conflicts \
  -f clusters/lab-k3s/argocd/install.yaml   # downloaded for one release tag (week 27 Day 1), never stable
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

```bash Seal a Secret for lab-k3s (Sealed Secrets)
kubectl create secret generic db-secret -n db --from-literal=POSTGRES_PASSWORD="$PW" \
  --dry-run=client -o yaml | kubeseal --format yaml > apps/db/overlays/lab-k3s/db-secret.sealed.yaml
```

```bash Make age keys for lab-kubeadm (SOPS): one for the cluster, one for you
mkdir -p ~/.config/sops/age
age-keygen -o ~/.config/sops/age/lab-kubeadm.txt
age-keygen -o ~/.config/sops/age/keys.txt
```

Put both public keys into `.sops.yaml` at the repo root:

```yaml .sops.yaml
creation_rules:
  - path_regex: (clusters/lab-kubeadm/|apps/.*/overlays/lab-kubeadm/).*\.enc\.yaml$
    encrypted_regex: ^(data|stringData)$
    age: age1clusterpublickey...,age1yourpublickey...
```

Then encrypt the secret file and commit it:

```bash Encrypt and commit
sops --encrypt --in-place apps/web/overlays/lab-kubeadm/web-token.enc.yaml
git add apps/web && git commit -m "feat: encrypted web token"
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

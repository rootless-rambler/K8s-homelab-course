---
week: 29
phase: 7
title: Secrets and checks
short: Secrets and checks
cluster: lab-k3s and lab-kubeadm
branch: phase-07/week-29-secrets-checks
summary: Store secrets encrypted in git with SOPS and age, or Sealed Secrets. Add a validation step that checks manifests before they're merged, using `kubectl --dry-run` or a linter such as kubeconform, run from a git pre-commit hook or CI job.
lede: You close the last gap in the repo: secrets. Sealed Secrets handles them on lab-k3s with Argo CD, and SOPS with age handles them on lab-kubeadm with Flux, so you can compare. Then you stop bad manifests before they merge, with kubeconform and gitleaks in a pre-commit hook and the same checks in a CI job on every pull request.
links: sealed sops age kubeconform
---
Until now, `db-secret`, `notes-db`, the VM user data and the Argo CD repo key were created by hand and kept out of git. By Sunday every Secret an app needs is in git, encrypted, and the only things kept outside are the decryption keys, backed up somewhere safe that isn't the repo.

Each day has the same shape as before: **Learn** explains the idea in plain words, **Do** walks you through it with what you should see, and **Check yourself** has answers hidden until you click. This week assumes you have Argo CD running on lab-k3s with the `root` Application and the `lab-infra` and `lab-apps` projects (weeks 27 and 28), and Flux bootstrapped on lab-kubeadm into `clusters/lab-kubeadm/flux/` with a `web` Kustomization (week 28). Nothing else is assumed: encryption, keys and CI are all explained from the beginning.

### This week's git habit
- Work on the branch `phase-07/week-29-secrets-checks`. Merge through a pull request whenever a step needs a cluster to see the change (Days 1 to 3), and once more at the end of Day 6.
- End every day with a commit.
- From Day 2 on, a Secret only goes into git encrypted. From Day 5 on, the hook and CI enforce that for you.

### What you'll have by Sunday
- Sealed Secrets on lab-k3s, managed by Argo CD, with your app secrets committed as SealedSecrets and the controller's key backed up.
- SOPS and age on lab-kubeadm, with Flux decrypting `*.enc.yaml` files at apply time.
- `ci/validate.sh`, run by a pre-commit hook and by a GitHub Actions workflow on every pull request.

## Day 1: Secrets in git, and installing Sealed Secrets
Goal: Understand the options for secrets in git, and install the Sealed Secrets controller on lab-k3s through Argo CD.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The links at the bottom are extra, for later.
:::

### Learn (25 min)

#### The problem: GitOps wants everything in git, but passwords can't go there
Since week 27 your rule has been "if it isn't in git, it doesn't exist". Argo CD and Flux rebuild the cluster from the repo. But a few things have stayed outside: the database password `db-secret`, the `notes-db` credentials, the VM user data and the key Argo CD uses to read the repo. You created them by hand with `kubectl create secret`. That means a rebuild needs you, your memory and those values. Week 30 is a full rebuild, so this hole has to close now.

You can't just commit the Secret YAML. A Kubernetes Secret is **base64-encoded, not encrypted**. Base64 is a way of writing any bytes using only safe letters, like writing a word in Morse code. Anyone can turn it back:

```text
cGFzc3dvcmQxMjM=   --base64 -d-->   password123
```

So a Secret in git is the password in git, readable by anyone who can clone the repo, forever (git keeps history). gitleaks from week 1 catches some of these, but not all, because base64 hides the pattern it looks for.

#### The fix: commit a locked box, not the letter
The idea behind both tools this week: encrypt the secret before it goes into git, so the repo only holds a locked box. Only something that has the right key can open it.

This uses **public-key encryption**, also called asymmetric encryption. You make a key *pair*:
- the **public key** can only *lock*. You can hand it to anyone, paste it in the repo, print it on a T-shirt;
- the **private key** can *unlock*. It must stay secret.

Think of a post box in the street. Anyone can drop a letter in through the slot (public key), but only the postman with the key to the back door can take letters out (private key). Where the analogy breaks: with a real post box you could prise it open with a crowbar. With modern encryption, without the private key there is no practical way in.

#### Option 1: Sealed Secrets (lab-k3s)
Sealed Secrets has two parts:
- a **controller**, a program running in the cluster, which creates a key pair on first start and keeps the private key in a Secret in `kube-system`;
- the **`kubeseal`** command on the host, which fetches the controller's public key (a certificate) and uses it to lock a normal Secret into a **SealedSecret**.

```text
the host                          git repo                     lab-k3s
plain Secret --kubeseal--> SealedSecret.yaml --Argo CD--> SealedSecret object
  (never committed)         (safe to commit)                   |
                                                    controller unlocks it with
                                                    its private key and creates
                                                    the normal Secret the app uses
```

A **SealedSecret** is a **custom resource**: a new kind of Kubernetes object that the Sealed Secrets project adds. The project installs a **CustomResourceDefinition** (CRD), which teaches the API server the new kind `SealedSecret` in the API group `bitnami.com` (version `v1alpha1`). After that, `kubectl get sealedsecrets` works like any built-in kind. Only *that* cluster's controller can open the box, which is exactly what you want.

#### Option 2: SOPS with age (lab-kubeadm, Day 3)
SOPS encrypts just the *values* inside a YAML file and leaves the keys readable, using an age key pair. Whoever holds the age private key can decrypt: you, or Flux inside the cluster. You will compare both tools by Day 3.

#### The new crown jewel: the private key
Either way, you swapped many secrets for one secret: the private key. Lose it and every sealed file in the repo is a locked box nobody can open (a rebuilt cluster makes a new, different key). Leak it and every secret is exposed. So today you back the key up outside git and outside the cluster, before you seal anything.

#### Installing the controller the GitOps way
You won't `helm install` by hand. The controller becomes another Argo CD Application in the `lab-infra` project (week 28), pulled from the project's Helm chart repository. Read the manifest you'll write:

```yaml clusters/lab-k3s/argocd/apps/sealed-secrets.yaml, annotated
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: sealed-secrets
  namespace: argocd                    # Applications always live in Argo CD's namespace
  annotations:
    argocd.argoproj.io/sync-wave: "-4" # sync early: apps that use secrets come later
spec:
  project: lab-infra                   # the project allowed to create cluster-wide things (the CRD)
  source:
    repoURL: https://bitnami-labs.github.io/sealed-secrets   # the Helm chart repository
    chart: sealed-secrets              # chart name inside that repository
    targetRevision: "<chart-version>"  # pin the exact chart version you found (step 2)
    helm:
      releaseName: sealed-secrets-controller   # the name kubeseal looks for by default
  destination:
    server: https://kubernetes.default.svc     # this cluster
    namespace: kube-system             # kubeseal also looks here by default
  syncPolicy:
    automated: {prune: false, selfHeal: true}  # heal drift, but never auto-delete it
```

Why `releaseName: sealed-secrets-controller`? `kubeseal` finds the controller by Service name, defaulting to `sealed-secrets-controller` in `kube-system`. The chart names its objects after the release, so this release name makes the defaults just work. Why `prune: false`? If the Application were ever pruned, the controller's key could go with it, and every SealedSecret would become unreadable.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Base64 | A way to write bytes as safe letters. Reversible by anyone, so not secret |
| Public key | Locks things. Safe to share |
| Private key | Unlocks things. Must stay secret and backed up |
| Sealed Secrets controller | The program in the cluster that holds the private key and unseals |
| `kubeseal` | The CLI that seals a Secret with the controller's public key |
| SealedSecret | The locked-box custom resource you commit to git |
| CRD | CustomResourceDefinition: teaches the API server a new kind of object |

### Do
1. **Start the branch and list what's still made by hand.**
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-07/week-29-secrets-checks
   grep -rn "create secret" notes/ README.md | head -20
   kubectl --context lab-k3s get secrets -A --field-selector type=Opaque | grep -v -E 'argocd|kube-system'
   ```
   You should see something like:
   ```text Expected output, roughly
   NAMESPACE   NAME               TYPE     DATA   AGE
   db          db-secret          Opaque   1      3w
   vms         notes-db           Opaque   1      2w
   vms         rocky1-userdata    Opaque   1      4w
   ```
   This is your to-do list for Day 2, plus `rocky1-tls` from week 25, which has type `kubernetes.io/tls` so this filter doesn't show it. Copy the list into `notes/week-29.md`. Your names may differ a little if earlier weeks used other names; use what you see.

   See the leak for yourself (use one of *your* secrets):
   ```bash
   kubectl --context lab-k3s -n db get secret db-secret -o jsonpath='{.data.POSTGRES_PASSWORD}' | base64 -d; echo
   ```
   You should see the plain password. That is all it takes, and why a Secret YAML must never be committed.

2. **Find the chart version to pin.**
   ```bash
   helm repo add sealed-secrets https://bitnami-labs.github.io/sealed-secrets
   helm repo update
   helm search repo sealed-secrets/sealed-secrets
   ```
   You should see one line with a `CHART VERSION` (the chart's own version, such as `2.x.y`) and an `APP VERSION` (the controller's version, such as `0.x.y`). Write both down: you pin the chart version in the Application and install `kubeseal` at the app version. If `helm repo add` fails, check the repository address on the project's GitHub page; this page uses `bitnami-labs.github.io`, which is where the project published it at the time of writing.

3. **Add the Application.** Type `clusters/lab-k3s/argocd/apps/sealed-secrets.yaml` from the annotated version above, with your chart version in `targetRevision`. Then add the chart repository to the `lab-infra` project, otherwise Argo CD refuses the source:
   ```yaml Added to clusters/lab-k3s/argocd/projects/lab-infra.yaml under spec.sourceRepos
       - https://bitnami-labs.github.io/sealed-secrets
   ```
   Commit, push (the first time, `git push -u origin phase-07/week-29-secrets-checks`) and merge to `main` through a pull request, as in week 27, so the root Application picks it up. Then check:
   ```bash
   argocd app get sealed-secrets
   kubectl -n kube-system get pods -l app.kubernetes.io/name=sealed-secrets
   kubectl get crd sealedsecrets.bitnami.com
   ```
   You should see `Sync Status: Synced` and `Health Status: Healthy`, one pod `sealed-secrets-controller-...` `Running`, and the CRD listed. If the app shows `application repo ... is not permitted in project 'lab-infra'`, step 3's `sourceRepos` line is missing or misspelled. If the pod label selector finds nothing, look for the pod by name and use the labels you see:
   ```bash
   kubectl -n kube-system get pods | grep sealed
   ```

4. **Install `kubeseal` at the matching version and fetch the public key.** Download the Linux amd64 tarball for the app version from the project's GitHub releases page (`kubeseal-<version>-linux-amd64.tar.gz`). With `gh` that is (put your app version in place of `v0.x.y`):
   ```bash
   gh release download v0.x.y -R bitnami-labs/sealed-secrets -p 'kubeseal-*-linux-amd64.tar.gz'
   tar xzf kubeseal-*-linux-amd64.tar.gz kubeseal
   install -m 0755 kubeseal ~/.local/bin/kubeseal && rm kubeseal kubeseal-*-linux-amd64.tar.gz
   kubeseal --version
   kubeseal --fetch-cert > ~/sealed-secrets-lab-k3s.pem
   head -1 ~/sealed-secrets-lab-k3s.pem
   ```
   You should see the version you downloaded, then `-----BEGIN CERTIFICATE-----`. That certificate is the public key: it can only lock. If `--fetch-cert` says it cannot find the service, the release name or namespace differs from the defaults; find the Service name, then pass it to `kubeseal`:
   ```bash
   kubectl -n kube-system get svc
   kubeseal --fetch-cert --controller-name <name> --controller-namespace kube-system > ~/sealed-secrets-lab-k3s.pem
   ```

5. **Back up the private key now**, outside the repo:
   ```bash
   kubectl -n kube-system get secret -l sealedsecrets.bitnami.com/sealed-secrets-key -o yaml > ~/sealed-secrets-key-backup.yaml
   chmod 600 ~/sealed-secrets-key-backup.yaml
   grep -c 'tls.key' ~/sealed-secrets-key-backup.yaml
   ```
   You should see a number of at least 1: the file holds the key pair Secret (or Secrets, once the controller has renewed its key). Then copy this file somewhere you would still have if the host's disk died: an encrypted USB stick, or an attachment in your password manager. A copy in your home directory on the same host is not a backup. Never put it in `~/k8s-lab`.

6. **Break it on purpose (thinking only).** In `notes/week-29.md`, answer: in week 30 you rebuild lab-k3s. Argo CD syncs your SealedSecrets before you restore this key. What does the new controller do on first start, and what happens to every SealedSecret? (Answer in Check yourself.)

7. **Commit.**
   ```bash
   git add . && git status --short
   git commit -m "feat: sealed secrets controller via argo cd"
   ```
   `git status --short` must not show any key backup or `.pem` file. They live in your home directory, not in the repo.

:::details Stuck? Reference solution (write yours first)
```yaml clusters/lab-k3s/argocd/apps/sealed-secrets.yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: sealed-secrets
  namespace: argocd
  annotations:
    argocd.argoproj.io/sync-wave: "-4"
spec:
  project: lab-infra
  source:
    repoURL: https://bitnami-labs.github.io/sealed-secrets
    chart: sealed-secrets
    targetRevision: "<chart-version>"   # the CHART VERSION from helm search
    helm:
      releaseName: sealed-secrets-controller
  destination:
    server: https://kubernetes.default.svc
    namespace: kube-system
  syncPolicy:
    automated: {prune: false, selfHeal: true}
```
:::

### Check yourself
:::details Why is a base64-encoded Secret in git a leak?
Base64 is encoding, not encryption. Anyone with the file runs `base64 -d` and reads the value, and git keeps it in history forever.
:::

:::details Who can decrypt a SealedSecret, and who can decrypt a SOPS file?
A SealedSecret: only the controller in the cluster it was sealed for, because only it has the private key. A SOPS file: anyone holding one of the age private keys it was encrypted to, which can be you and the cluster.
:::

:::details What happens in week 30 if you forget to restore the key before Argo CD syncs?
The new controller finds no key and generates a fresh key pair. Your SealedSecrets were locked with the old public key, so it cannot open any of them, and the apps start without their Secrets. Restoring the old key and restarting the controller fixes it.
:::

:::details Where did you put the key backup, and would you still have it if the host's disk died?
Only you can answer. If the only copy is on the host, the answer is no: move a copy off the host today.
:::

Docs: sealed secconcept gleaks

## Day 2: Seal your lab-k3s secrets
Goal: Replace every hand-made Secret on lab-k3s with a SealedSecret in git, and understand scopes and rotation.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (20 min)

#### Sealing without leaving a plain copy lying around
`kubeseal` reads a normal Secret manifest on its input and writes a SealedSecret on its output. The trick is to make that input without the plain Secret ever reaching the cluster or a file. You already know the tool: `kubectl create secret ... --dry-run=client -o yaml` *prints* a Secret instead of creating it. Pipe that print straight into `kubeseal`:

```text
kubectl create secret ... --dry-run=client -o yaml  |  kubeseal --format yaml  >  db-secret.sealed.yaml
   (prints a plain Secret to the pipe only)            (locks it)                (only the locked box hits disk)
```

The plain text only lives for a moment inside the pipe. The file on disk is safe to commit.

#### What the sealed file looks like

```yaml db-secret.sealed.yaml, annotated
apiVersion: bitnami.com/v1alpha1     # the API group the CRD added on Day 1
kind: SealedSecret
metadata:
  name: db-secret                    # same name as the Secret it will become
  namespace: db                      # same namespace too
spec:
  encryptedData:
    POSTGRES_PASSWORD: AgBy3i4OJSWK...   # the locked value: long random-looking text
  template:                          # what the unsealed Secret will look like
    metadata:
      name: db-secret
      namespace: db                  # labels and annotations from your input go here too
```

The key name `POSTGRES_PASSWORD` stays readable; only the value is locked. When the controller sees this object, it unlocks each value and creates (and from then on owns) a normal Secret called `db-secret` in `db`.

#### Scopes: the box is addressed to one name and one place
By default a SealedSecret is **strict**: the name and namespace are mixed into the encryption. Think of a registered letter addressed to "db-secret, flat db". If someone copies it and changes the address to their own namespace, it won't open. That stops a person who can create objects in namespace `dev` from copying your production SealedSecret into `dev` and reading the result.

| Scope | Can be renamed? | Can move namespace? | Use when |
|---|---|---|---|
| `strict` (default) | no | no | almost always |
| `namespace-wide` | yes | no | you need to rename within one namespace |
| `cluster-wide` | yes | yes | the same Secret really must appear anywhere |

You pick a scope with the `--scope` flag of `kubeseal` (for example `--scope namespace-wide`). Stay with strict.

#### Taking over a Secret that already exists
Your `db-secret` already exists, made by hand. The controller will not overwrite a Secret it doesn't own; it reports something like `Resource "db-secret" already exists and is not managed by SealedSecret` instead. You have two ways out:
- delete the hand-made Secret after the SealedSecret is in the cluster, and the controller creates its own a moment later, or
- add the annotation `sealedsecrets.bitnami.com/managed: "true"` to the hand-made Secret, which tells the controller "you may take this over". No gap, nothing restarts.

You'll use the annotation today.

#### Two different kinds of "rotation"
- **Key renewal**: every 30 days by default the controller adds a fresh sealing key pair. It keeps the old ones, so old SealedSecrets still open. New seals use the newest key. That is why the Day 1 backup command grabs *every* key Secret, and why you refresh the backup now and then.
- **Secret rotation**: changing the actual password. That is your job: seal a new value, commit it, and make the app (here, the database) accept it. Renewing the key does *not* change your passwords.

Today you seal the **current** values, so nothing breaks. Changing a password is a separate, deliberate step.

#### Words you just met

| Word | Plain meaning |
|---|---|
| `--dry-run=client -o yaml` | Print the object instead of creating it |
| `encryptedData` | The locked values inside a SealedSecret |
| `template` | What the unsealed Secret's metadata will be |
| Scope | What the box is tied to: name and namespace (strict), namespace only, or nothing |
| Managed annotation | Permission for the controller to take over an existing Secret |
| Key renewal | The controller adding a new sealing key, keeping the old ones |

### Do
1. **Seal `db-secret` with its current value.** Read the value into a shell variable (never echo it), seal it, then forget it:
   ```bash
   cd ~/k8s-lab
   PW=$(kubectl -n db get secret db-secret -o jsonpath='{.data.POSTGRES_PASSWORD}' | base64 -d)
   kubectl create secret generic db-secret -n db --from-literal=POSTGRES_PASSWORD="$PW" \
     --dry-run=client -o yaml | kubeseal --format yaml > apps/db/overlays/lab-k3s/db-secret.sealed.yaml
   unset PW
   grep -E 'kind:|POSTGRES_PASSWORD' apps/db/overlays/lab-k3s/db-secret.sealed.yaml
   ```
   You should see `kind: SealedSecret` and a `POSTGRES_PASSWORD:` line followed by a long blob starting with something like `Ag...`. If you see the real password anywhere in the file, stop: you probably skipped the `| kubeseal` part. Delete the file and redo it.

   Add `db-secret.sealed.yaml` to the `resources:` list in `apps/db/overlays/lab-k3s/kustomization.yaml`, and render it to check:
   ```bash
   kubectl kustomize apps/db/overlays/lab-k3s | grep -A2 'kind: SealedSecret'
   ```

2. **Seal `notes-db` and the VM user data** the same way. `notes-db` has one key, `PGPASSWORD` (week 26). rocky1's user data Secret `rocky1-userdata` came from the file `~/rocky1-userdata.yaml` (week 24):
   ```bash
   PW=$(kubectl -n vms get secret notes-db -o jsonpath='{.data.PGPASSWORD}' | base64 -d)
   kubectl create secret generic notes-db -n vms --from-literal=PGPASSWORD="$PW" \
     --dry-run=client -o yaml | kubeseal --format yaml > apps/vms/notes-db.sealed.yaml
   unset PW
   kubectl create secret generic rocky1-userdata -n vms --from-file=userdata=$HOME/rocky1-userdata.yaml \
     --dry-run=client -o yaml | kubeseal --format yaml > apps/vms/rocky1-userdata.sealed.yaml
   ```
   Seal week 25's TLS Secret `rocky1-tls` the same way. Week 25 deleted the key file, so read the certificate and key back out of the live Secret; `<(...)` hands each to `kubectl` without writing it to disk (if the Secret is gone, make a new pair as in week 25 Day 3 first):
   ```bash
   kubectl create secret tls rocky1-tls -n vms \
     --cert=<(kubectl -n vms get secret rocky1-tls -o jsonpath='{.data.tls\.crt}' | base64 -d) \
     --key=<(kubectl -n vms get secret rocky1-tls -o jsonpath='{.data.tls\.key}' | base64 -d) \
     --dry-run=client -o yaml | kubeseal --format yaml > apps/vms/rocky1-tls.sealed.yaml
   ```
   Put each file in the kustomization of the folder you keep them in (the paths above assume `apps/vms/kustomization.yaml`; use yours). If a `.gitignore` entry kept the plain user data file out of git, leave it: the plain file still must never be committed. Only the `.sealed.yaml` goes in. `apps/vms/rocky1/apply.sh` (week 24) no longer has a job: Argo CD applies the folder and the controller makes the Secret, so delete it. To change the user data from now on, edit `~/rocky1-userdata.yaml` and seal it again.

3. **Let the controller take over the existing Secrets, then merge.**
   ```bash
   kubectl -n db  annotate secret db-secret        sealedsecrets.bitnami.com/managed=true
   kubectl -n vms annotate secret notes-db         sealedsecrets.bitnami.com/managed=true
   kubectl -n vms annotate secret rocky1-userdata  sealedsecrets.bitnami.com/managed=true
   kubectl -n vms annotate secret rocky1-tls       sealedsecrets.bitnami.com/managed=true
   ```
   Commit, push and merge through a pull request, then (after Argo CD syncs) check:
   ```bash
   kubectl -n vms get sealedsecrets,secrets
   kubectl -n kube-system logs deploy/sealed-secrets-controller --tail 20
   ```
   You should see something like:
   ```text Expected output, roughly
   NAME                                       STATUS   SYNCED   AGE
   sealedsecret.bitnami.com/notes-db                   True     1m
   sealedsecret.bitnami.com/rocky1-tls                 True     1m
   sealedsecret.bitnami.com/rocky1-userdata            True     1m

   NAME                     TYPE                DATA   AGE
   secret/notes-db          Opaque              1      2w
   secret/rocky1-tls        kubernetes.io/tls   2      2w
   secret/rocky1-userdata   Opaque              1      4w
   ```
   `SYNCED True` means the controller unlocked it and wrote the Secret. The log should show lines like `Updating vms/notes-db`. If `SYNCED` is `False`, describe it and read the Events:
   ```bash
   kubectl -n vms describe sealedsecret notes-db
   ```
   `already exists and is not managed by SealedSecret` means the annotation is missing; `no key could decrypt secret` means it was sealed for another cluster or another name (see step 5). Older controller versions may not print the STATUS and SYNCED columns; `describe` always works.

4. **Seal Argo CD's repository credential.** This is the SSH deploy key Argo CD uses to read the repo (week 27). Argo CD recognises a repository Secret by its label, so add the label before sealing:
   ```bash
   kubectl create secret generic repo-k8s-lab -n argocd \
     --from-literal=type=git \
     --from-literal=url=git@github.com:$(gh api user -q .login)/k8s-lab.git \
     --from-file=sshPrivateKey=$HOME/.ssh/argocd-k8s-lab \
     --dry-run=client -o yaml \
   | kubectl label --local -f - argocd.argoproj.io/secret-type=repository -o yaml \
   | kubeseal --format yaml > clusters/lab-k3s/argocd/repo-credential.sealed.yaml
   grep -A3 'labels' clusters/lab-k3s/argocd/repo-credential.sealed.yaml
   ```
   You should see the `argocd.argoproj.io/secret-type: repository` label under `spec.template.metadata`. Apply it once by hand, check Argo CD still sees the repo, then delete the old Secret that `argocd repo add` made (it has a generated name such as `repo-123456789`):
   ```bash
   kubectl apply -f clusters/lab-k3s/argocd/repo-credential.sealed.yaml
   kubectl -n argocd get secrets -l argocd.argoproj.io/secret-type=repository
   argocd repo list
   ```
   You should see both Secrets, and `argocd repo list` shows the repo `Successful`. Delete the old one by name (put the generated name in place of `<old-name>`), then list the repos again; it should still be `Successful`:
   ```bash
   kubectl -n argocd delete secret <old-name>
   argocd repo list
   ```

   Note the chicken-and-egg problem for week 30. Argo CD needs this credential to read the repo, but the credential *is in* the repo. So on a rebuild you apply this one file by hand. Write that in `notes/rebuild.md` now.

5. **Break it on purpose: test the strict scope.**
   ```bash
   sed 's/name: db-secret/name: db-secret-copy/' apps/db/overlays/lab-k3s/db-secret.sealed.yaml > /tmp/copy.yaml
   kubectl apply -f /tmp/copy.yaml
   kubectl -n db describe sealedsecret db-secret-copy | tail -5
   ```
   You should see an event with a reason like `ErrUnsealFailed` and a message containing `no key could decrypt secret`. The lock remembers the original name, so a renamed copy won't open. This is what stops a copied SealedSecret being read somewhere else. Clean up:
   ```bash
   kubectl -n db delete sealedsecret db-secret-copy && rm /tmp/copy.yaml
   ```

6. **Scan for plain secrets and commit.** gitleaks has been in your pre-commit hooks since week 1:
   ```bash
   pre-commit run gitleaks --all-files
   git add . && git commit -m "feat: sealed secrets for lab-k3s apps"
   ```
   You should see `Passed` for gitleaks. If it fails on a `.sealed.yaml` file, that's usually a false positive on the long random blob; look at the finding, and note it for Day 6 where you handle false positives properly.

:::details How would you actually change the database password from git? (worked answer)
First, seal a new value: repeat the step 1 command with `$(openssl rand -hex 16)` in place of `$PW`.

Second, change the password inside Postgres to the same value. The Postgres image reads `POSTGRES_PASSWORD` only when it first creates the database, so updating the Secret alone does nothing to an existing database. Run this in the database pod, with your new value:

```bash
psql -c "ALTER USER postgres PASSWORD 'the-new-value'"
```

Third, commit and merge; the controller updates the Secret.

Fourth, restart the pods that read it, because environment variables from a Secret are read only when a container starts (put your StatefulSet's name in place of `<name>`):

```bash
kubectl -n db rollout restart statefulset/<name>
```
:::

### Check yourself
:::details Why did renaming the SealedSecret make it fail to decrypt?
Strict scope mixes the name and namespace into the encryption. A different name means the controller can't open it.
:::

:::details Which secret has to be applied by hand during a rebuild, and why?
The Argo CD repository credential. Argo CD can't read the repo, and so can't sync anything from it, until that credential exists.
:::

:::details What does the controller's key renewal do to your passwords?
Nothing. It adds a new sealing key for future seals and keeps the old keys, so existing SealedSecrets still open. Changing a password is a separate job you do yourself.
:::

:::details Why annotate the existing Secret with `sealedsecrets.bitnami.com/managed=true`?
The controller won't overwrite a Secret it didn't create. The annotation gives it permission to take over, with no gap where the Secret is missing.
:::

Docs: sealed sec

## Day 3: SOPS and age with Flux on lab-kubeadm
Goal: Encrypt secrets for lab-kubeadm with SOPS and age, and let Flux decrypt them when it applies.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The Flux SOPS guide linked at the bottom is the official reference if something differs in your version.
:::

### Learn (25 min)

#### A second way to lock secrets, and why learn both
Sealed Secrets locks the *whole* Secret, and only the cluster can unlock it. That's simple, but you can never read your own sealed file again, and the lock belongs to one cluster. SOPS takes a different approach, and Flux supports it out of the box. Using one tool per cluster lets you feel the difference.

#### age: the padlock
**age** (pronounced like the word) is a small encryption tool. `age-keygen` makes a key pair in one text file:

```text ~/.config/sops/age/lab-kubeadm.txt, roughly
# created: 2026-12-17T19:02:11Z
# public key: age1q2w3e4r5t6y7u8i9o0p...      <- share this: it only locks
AGE-SECRET-KEY-1QWERTYASDFGH...               <- keep this secret: it unlocks
```

You'll make two key pairs: one for the cluster (`lab-kubeadm.txt`) and one for you (`keys.txt`, the file SOPS looks in by default).

#### SOPS: locks the values, leaves the labels readable
**SOPS** (Secrets OPerationS) encrypts the *values* in a YAML file and leaves the keys and the structure in plain sight. Picture a filing cabinet where every drawer label is readable but each drawer has its own padlock. You can see that there's a drawer called `TOKEN` and that someone changed it yesterday, but not what's inside.

```yaml web-token.enc.yaml after SOPS, annotated (shortened)
apiVersion: v1                 # readable: SOPS only touches data/stringData (see the rule below)
kind: Secret
metadata:
  name: web-token
  namespace: web
data:
  TOKEN: ENC[AES256_GCM,data:q8Zx...,iv:...,tag:...,type:str]   # the locked value
sops:                          # added by SOPS: how to unlock this file
  age:
    - recipient: age1q2w3e...  # the cluster's public key
      enc: |                   # a copy of the file's data key, locked for that recipient
        -----BEGIN AGE ENCRYPTED FILE-----
        ...
    - recipient: age1zx9c...   # your personal public key
      enc: |
        ...
  lastmodified: "2026-12-17T19:10:00Z"
  mac: ENC[...]                # a tamper check over the whole file
  encrypted_regex: ^(data|stringData)$
  version: 3.x.y
```

Read the `sops:` block: SOPS makes one random *data key* for the file, locks the values with it, then stores a copy of that data key locked for *each* recipient. Anyone holding any one of those private keys can unlock the data key and then the values. That's why you encrypt to two recipients:
- the **cluster key**, so Flux can decrypt without you;
- your **personal key**, so you can still read and edit the file if the cluster's key is ever lost.

#### `.sops.yaml`: the rules, so you don't have to remember flags
A file called `.sops.yaml` at the root of the repo says which files use which keys:

```yaml .sops.yaml, annotated
creation_rules:
  - path_regex: (clusters/lab-kubeadm/|apps/.*/overlays/lab-kubeadm/).*\.enc\.yaml$  # which files this rule is for
    encrypted_regex: ^(data|stringData)$    # only encrypt values under these keys
    age: >-                                 # the recipients, comma-separated
      age1...cluster-public-key...,
      age1...your-personal-public-key...
```

Without `encrypted_regex`, SOPS would encrypt *every* value, including `apiVersion` and `kind`, and Kubernetes couldn't even tell what kind of object the file is.

#### How Flux decrypts
Flux's kustomize-controller reads your folder, builds it with Kustomize, and applies the result. If the Flux `Kustomization` has a `decryption` section, it first decrypts any SOPS-encrypted values using a private key from a Secret in `flux-system`:

```text
git: web-token.enc.yaml (locked) --> kustomize-controller --(age key from Secret sops-age)--> plain Secret applied to the cluster
```

The plain values exist only inside the cluster, never in git and never in CI (Day 5). Careful with names: a Flux **`Kustomization`** (kind, `kustomize.toolkit.fluxcd.io/v1`) is Flux's "apply this folder" object; a **`kustomization.yaml`** is Kustomize's file listing resources. Same word, two things.

#### Sealed Secrets and SOPS side by side

| | Sealed Secrets (lab-k3s) | SOPS with age (lab-kubeadm) |
|---|---|---|
| Who can decrypt | only that cluster's controller | anyone holding a recipient key: you and the cluster |
| Can you read your own file? | no | yes, with `sops --decrypt` |
| What's readable in git | key names | key names and the whole structure |
| Extra in the cluster | a controller and a CRD | nothing new: Flux does it |

#### Words you just met

| Word | Plain meaning |
|---|---|
| age | A small encryption tool with short text keys (`age1...` public, `AGE-SECRET-KEY-1...` private) |
| SOPS | Encrypts the values in a structured file, leaving the keys readable |
| Recipient | A public key a file is encrypted to; its private key can decrypt |
| `.sops.yaml` | Repo rules: which paths, which keys, which fields |
| `decryption` | The part of a Flux Kustomization that turns SOPS decryption on |

### Do
1. **Install the tools and make two keys.** age is packaged in EPEL; SOPS is downloaded from its GitHub releases page (`getsops/sops`), as a single binary named like `sops-v3.x.y.linux.amd64`:
   ```bash
   sudo dnf install -y epel-release && sudo dnf install -y age
   mkdir -p ~/Downloads && cd ~/Downloads && gh release download -R getsops/sops -p 'sops-v3.*.linux.amd64'
   install -m 0755 ~/Downloads/sops-v3.*.linux.amd64 ~/.local/bin/sops
   cd ~/k8s-lab
   age --version && sops --version
   mkdir -p ~/.config/sops/age && chmod 700 ~/.config/sops/age
   age-keygen -o ~/.config/sops/age/lab-kubeadm.txt
   age-keygen -o ~/.config/sops/age/keys.txt
   grep 'public key' ~/.config/sops/age/*.txt
   ```
   You should see two lines, each with an `age1...` public key. Write both into `notes/week-29.md`: public keys are safe to keep in the repo. If the `dnf` install of age finds nothing, download age from its GitHub releases page (`FiloSottile/age`) instead. If `sops --version` warns that a newer version exists, that's fine.

   Back up **both private key files** with the Sealed Secrets key from Day 1, off the host.

2. **Give Flux the cluster's private key.**
   ```bash
   kubectl --context lab-kubeadm -n flux-system create secret generic sops-age \
     --from-file=age.agekey=$HOME/.config/sops/age/lab-kubeadm.txt
   ```
   You should see `secret/sops-age created`. The key name inside the Secret must end in `.agekey`; that's how Flux knows it's an age key. This is the one Secret on lab-kubeadm you create by hand. It has to be: it's the key that opens all the others.

3. **Write `.sops.yaml`, then create and encrypt a secret.** Type `.sops.yaml` at the repo root from the annotated version, with your two public keys. Then, from the repo root:
   ```bash
   cd ~/k8s-lab
   kubectl create secret generic web-token -n web --from-literal=TOKEN="$(openssl rand -hex 16)" \
     --dry-run=client -o yaml > apps/web/overlays/lab-kubeadm/web-token.enc.yaml
   sops --encrypt --in-place apps/web/overlays/lab-kubeadm/web-token.enc.yaml
   head -12 apps/web/overlays/lab-kubeadm/web-token.enc.yaml
   ```
   For a moment the file is plain, so run the two commands together and never `git add` in between. You should see `TOKEN: ENC[AES256_GCM,...` and further down a `sops:` block with two `recipient:` lines. If `sops` says `no matching creation rules found`, the path didn't match `path_regex`: run it from the repo root and check the regex against the path character by character.

   Prove you can read it back with your personal key:
   ```bash
   sops --decrypt apps/web/overlays/lab-kubeadm/web-token.enc.yaml | grep TOKEN
   ```
   You should see `TOKEN:` followed by a base64 value. SOPS found your key in `~/.config/sops/age/keys.txt` automatically.

4. **Turn on decryption in Flux and deliver it.** Add the file to `resources:` in `apps/web/overlays/lab-kubeadm/kustomization.yaml`, and add this to the spec of the `web` Flux Kustomization in `clusters/lab-kubeadm/flux/web.yaml`:
   ```yaml Added to spec in clusters/lab-kubeadm/flux/web.yaml
     decryption:
       provider: sops        # the only provider value Flux supports
       secretRef:
         name: sops-age      # the Secret from step 2, in flux-system
   ```
   Merge through a pull request, then:
   ```bash
   flux --context lab-kubeadm reconcile kustomization web --with-source
   flux --context lab-kubeadm get kustomizations web
   kubectl --context lab-kubeadm -n web get secret web-token -o jsonpath='{.data.TOKEN}' | base64 -d; echo
   sops --decrypt --extract '["data"]["TOKEN"]' apps/web/overlays/lab-kubeadm/web-token.enc.yaml | base64 -d; echo
   ```
   You should see `READY True` with `Applied revision: main@sha1:...`, then the same 32-character hex token printed twice: once from the cluster, once from your local decrypt. Same value means Flux decrypted correctly.

5. **Break it on purpose: a file the cluster can't open.** Encrypt a second secret to your personal key only, overriding the rules on the command line:
   ```bash
   MY_KEY=$(grep 'public key' ~/.config/sops/age/keys.txt | awk '{print $4}')
   kubectl create secret generic web-extra -n web --from-literal=X=1 --dry-run=client -o yaml \
     > apps/web/overlays/lab-kubeadm/web-extra.enc.yaml
   sops --encrypt --in-place --encrypted-regex '^(data|stringData)$' --age "$MY_KEY" \
     apps/web/overlays/lab-kubeadm/web-extra.enc.yaml
   ```
   Add it to the overlay's `kustomization.yaml`, merge, reconcile, and read the result:
   ```bash
   flux --context lab-kubeadm get kustomizations web
   flux --context lab-kubeadm events --for Kustomization/web
   ```
   You should see `READY False` with a message something like `decryption failed for 'web-extra': ... failed to get the data key required to decrypt the SOPS file`. The cluster's key isn't one of the file's recipients. Notice the cluster keeps running the last good revision; Flux applies all or nothing.

   Fix it by re-encrypting to the recipients in `.sops.yaml`:
   ```bash
   sops updatekeys apps/web/overlays/lab-kubeadm/web-extra.enc.yaml    # answer y
   grep -c recipient apps/web/overlays/lab-kubeadm/web-extra.enc.yaml
   ```
   You should see `2`. Merge, reconcile, and `READY` goes back to `True`. Then remove `web-extra` from the overlay and delete the file, since it was only a test.

6. **Commit.**
   ```bash
   git add . && git commit -m "feat: sops and age for lab-kubeadm via flux"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml .sops.yaml
creation_rules:
  - path_regex: (clusters/lab-kubeadm/|apps/.*/overlays/lab-kubeadm/).*\.enc\.yaml$
    encrypted_regex: ^(data|stringData)$
    age: >-
      age1...the-lab-kubeadm-public-key...,
      age1...your-personal-public-key...
```
```yaml Added to the web Flux Kustomization spec
  decryption:
    provider: sops
    secretRef:
      name: sops-age
```
:::

### Check yourself
:::details What part of a SOPS-encrypted Secret stays readable in git, and why is that useful?
Everything except the values under `data` and `stringData`: the kind, name, namespace and key names. Diffs and reviews still show which key changed and when, without showing the value.
:::

:::details Why encrypt to two age keys?
The cluster key lets Flux decrypt without you. Your personal key lets you read and edit the file even if the cluster's key is lost. Either private key alone can decrypt.
:::

:::details Where do the decrypted values exist, and where don't they?
Only in the cluster, as the Secret Flux applies, and briefly on your screen when you run `sops --decrypt`. Not in git, not in CI, not on GitHub.
:::

:::details What did Flux do to the running app when decryption failed?
Nothing. It refused to apply the new revision, marked the Kustomization `Ready False`, and the cluster kept the last good state.
:::

Docs: sops age fluxsops

## Day 4: Validate manifests before they merge
Goal: Write one script that renders every overlay and checks it with kubeconform, including your custom resources.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (20 min)

#### The problem: GitOps applies mistakes faithfully
Argo CD and Flux do exactly what git says. That's the point, and also the danger. A typo merged to `main` is applied to the cluster within minutes. Some typos fail loudly at apply time. Others are worse: they're quietly accepted and do nothing. Today you build a spell-checker that runs *before* anything merges.

#### What a schema is
Every Kubernetes kind has a **schema**: a machine-readable description of which fields exist, what type each is (number, string, list) and which are required. The API server publishes these as **OpenAPI** documents. Think of it as the form at the post office: boxes with labels, some must be filled in, a box for a date only takes a date.

**kubeconform** checks your YAML against those forms, offline and fast, without a cluster. It has copies of the schemas for each Kubernetes version.

#### What `-strict` adds
By default a validator only checks the boxes it knows. `-strict` also rejects boxes that don't exist on the form. That catches the most dangerous kind of typo:

```yaml A typo that a plain check can miss
spec:
  replica: 3        # wrong: the field is "replicas". Without -strict this can slip through,
                    # and the Deployment quietly runs the default of 1 pod
```

With `-strict` you get something like `additionalProperties 'replica' not allowed`.

#### Custom resources need their own forms
kubeconform ships the built-in kinds only. Your repo also has SealedSecrets, VirtualMachines, Argo CD Applications, Flux Kustomizations, Istio and Gateway API objects. Each comes from a CRD, and each CRD has its own schema. The community **CRDs catalog** (`datreeio/CRDs-catalog` on GitHub) publishes JSON schemas for many popular CRDs at predictable URLs. You give kubeconform a URL *template*, and it fills in the group, kind and version:

```text
{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json
   bitnami.com / sealedsecret _ v1alpha1 .json      for a SealedSecret
   kubevirt.io / virtualmachine _ v1 .json          for a VirtualMachine
```

Anything still missing can be skipped with `-ignore-missing-schemas` rather than failing the whole run. Note which ones get skipped: those aren't being checked.

#### Check what Kustomize produces, not the raw files
Your overlays patch the base. A base can be valid and a patch can break it, or the reverse. So the script runs `kubectl kustomize <folder>` first and validates the *output*: exactly what Argo CD or Flux will apply.

```text
apps/web/overlays/lab-k3s --kubectl kustomize--> one rendered YAML stream --kubeconform -strict--> pass / fail
```

#### The SOPS wrinkle
SOPS adds a top-level `sops:` field to encrypted Secrets. That box isn't on a Secret's form, so `-strict` rejects it. The script handles this by adding `-skip Secret` for folders that contain `*.enc.yaml` files. Encrypted Secrets are tiny and checked by Flux at apply time anyway; everything else in those folders is still checked strictly.

#### The other check: a server-side dry run
`kubectl apply --dry-run=server` sends your objects to the real API server, which runs every check including **admission webhooks** (extra checks installed by projects like KubeVirt and Istio), then throws the result away. It's the most complete check, but needs a reachable cluster with the CRDs installed.

| | kubeconform | `--dry-run=server` |
|---|---|---|
| Needs a cluster | no | yes |
| Speed | very fast | slower |
| Catches unknown fields and wrong types | yes, with `-strict` | yes |
| Catches webhook rules (for example a bad KubeVirt `runStrategy`) | no | yes |
| Works in CI on GitHub | yes | only if CI can reach your cluster (yours can't) |

So: kubeconform everywhere, server dry runs from your host before risky merges.

Neither check knows if a change is *wrong*. An image tag that doesn't exist, or a NetworkPolicy that blocks your own app, is perfectly valid YAML. Week 30 makes you live through exactly that.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Schema | The form: which fields a kind has and what type each is |
| OpenAPI | The standard format Kubernetes uses to publish its schemas |
| kubeconform | An offline validator that checks YAML against schemas |
| `-strict` | Also reject fields that aren't in the schema |
| CRDs catalog | A community collection of schemas for custom resources |
| Admission webhook | An extra check a project adds to the API server |
| Server dry run | Ask the real API server to validate without saving anything |

### Do
1. **Install kubeconform.** Download the Linux amd64 tarball from the project's GitHub releases page (`yannh/kubeconform`), then unpack and install it:
   ```bash
   gh release download -R yannh/kubeconform -p 'kubeconform-linux-amd64.tar.gz'
   tar xzf kubeconform-linux-amd64.tar.gz kubeconform
   install -m 0755 kubeconform ~/.local/bin/ && rm kubeconform kubeconform-linux-amd64.tar.gz
   kubeconform -v
   ```
   You should see a version such as `v0.7.0`. Note it: Day 5 pins the same version in CI.

2. **Try it on one folder by hand** before writing a script:
   ```bash
   cd ~/k8s-lab
   kubectl kustomize apps/web/overlays/lab-k3s | kubeconform -strict -summary
   ```
   You should see something like:
   ```text Expected output, roughly
   Summary: 5 resources found parsing stdin - Valid: 5, Invalid: 0, Errors: 0, Skipped: 0
   ```
   Now a folder with custom resources:
   ```bash
   kubectl kustomize apps/vms | kubeconform -strict -summary
   ```
   Without the catalog you'll see errors like `could not find schema for VirtualMachine`. That's the problem the next step solves.

3. **Write `ci/validate.sh`.** Type it from this annotated version:
   ```bash ci/validate.sh, annotated
   #!/bin/bash
   # Render every kustomization in the repo and validate it with kubeconform.
   set -uo pipefail                       # no -e: keep going so you see every failure
   CATALOG='https://raw.githubusercontent.com/datreeio/CRDs-catalog/main/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json'
   fail=0
   tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
   while IFS= read -r k; do
     dir=$(dirname "$k")
     case "$dir" in *flux-system*) continue ;; esac   # Flux's own generated files: skip
     extra=()
     if ls "$dir"/*.enc.yaml >/dev/null 2>&1; then
       extra=(-skip Secret)               # SOPS adds a "sops:" field that -strict rejects
     fi
     echo "== $dir"
     if ! kubectl kustomize "$dir" > "$tmp/rendered.yaml" 2> "$tmp/err"; then
       cat "$tmp/err"; fail=1; continue   # it doesn't even render: that's a failure too
     fi
     kubeconform -strict -summary -ignore-missing-schemas "${extra[@]}" \
       -schema-location default -schema-location "$CATALOG" "$tmp/rendered.yaml" || fail=1
   done < <(find apps clusters -name kustomization.yaml -not -path '*/charts/*' | sort)
   exit $fail                             # non-zero means "something failed": CI goes red
   ```
   The `-schema-location default` line keeps the built-in schemas; the second adds the catalog. `-ignore-missing-schemas` skips kinds found in neither, and the summary's `Skipped:` count tells you how many.

4. **Run it and fix what it finds.**
   ```bash
   chmod +x ci/validate.sh && ci/validate.sh; echo "exit code: $?"
   ```
   You should see one `== folder` header per kustomization, each followed by a `Summary:` line, and finally `exit code: 0` if everything passed. Expect a few real problems in older folders. Read each error: it names the file (`rendered.yaml`), the kind and name, and the field. Fix it in the source file, not the rendered one, and run again until the exit code is 0. A folder that only prints a `kubectl kustomize` error has a broken `kustomization.yaml` (a missing file, usually).

5. **Add a server-side dry run script** for when you can reach a cluster:
   ```bash ci/dry-run.sh
   #!/bin/bash
   # Usage: ci/dry-run.sh <context> <kustomize-folder>
   set -euo pipefail
   kubectl kustomize "$2" | kubectl --context "$1" apply --dry-run=server -f -
   ```
   ```bash
   chmod +x ci/dry-run.sh
   ci/dry-run.sh lab-k3s apps/vms
   ci/dry-run.sh lab-kubeadm apps/bookinfo/overlays/lab-kubeadm
   ```
   You should see one line per object ending in `(server dry run)`, such as `virtualmachine.kubevirt.io/rocky1 unchanged (server dry run)`. Nothing actually changes. Then check the Istio routing with Istio's own analyser, pointing it at your Bookinfo routing files but not their `kustomization.yaml`, which isn't a Kubernetes object (Bookinfo runs in the `default` namespace):
   ```bash
   istioctl --context lab-kubeadm analyze -n default $(ls apps/bookinfo/routing/*.yaml | grep -v kustomization.yaml)
   ```
   You should see `✔ No validation issues found when analyzing namespace: default.` or a list of warnings such as a VirtualService pointing at a subset that no DestinationRule defines.

6. **Break it on purpose, on a throwaway branch.**
   ```bash
   git switch -c test/validate-breaks          # your uncommitted ci/ scripts come along
   sed -i 's/^\(\s*\)replicas:/\1replica:/' apps/web/base/deployment.yaml
   sed -i 's/runStrategy: Always/runStrategy: Allways/' apps/vms/rocky1/vm.yaml
   ci/validate.sh; echo "exit code: $?"
   ```
   You should see the web base and every overlay built on it fail with something like `additionalProperties 'replica' not allowed`, and `exit code: 1`. The `Allways` typo probably *passes* kubeconform, because KubeVirt's published schema describes `runStrategy` as any string. Now try the server:
   ```bash
   ci/dry-run.sh lab-k3s apps/vms
   ```
   KubeVirt's admission webhook should reject it with an error mentioning the invalid run strategy. That's the table above in action: schemas catch shape, webhooks catch meaning. If both checks pass on your version, write that down: it means nothing in your pipeline would have caught it.

   Throw the branch away:
   ```bash
   git checkout -- . && git switch phase-07/week-29-secrets-checks && git branch -D test/validate-breaks
   ```

7. **Commit.**
   ```bash
   git add ci && git commit -m "feat: manifest validation script"
   ```

:::details What if a CRD has no schema in the catalog?
It shows up in the `Skipped:` count. You can generate a schema yourself from the CRD with the `openapi2jsonschema.py` script in the kubeconform repository, keep it under `ci/schemas/`, and add `-schema-location 'ci/schemas/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json'`. For a homelab, writing the skipped kinds in `notes/week-29.md` is enough.
:::

### Check yourself
:::details What does `-strict` catch that plain validation doesn't?
Fields that don't exist in the schema, such as `replica:` instead of `replicas:`, which would otherwise be quietly ignored.
:::

:::details Why validate the rendered output rather than the files?
Because overlays and patches change the base. The rendered output is exactly what Argo CD or Flux will apply, and a patch can break a valid base.
:::

:::details What does a server-side dry run check that kubeconform can't?
Admission webhooks and the cluster's real API version: for example KubeVirt rejecting an invalid `runStrategy`, or a kind your cluster doesn't have installed.
:::

:::details Why does the script add `-skip Secret` in folders with `*.enc.yaml` files?
SOPS adds a top-level `sops:` field that isn't in the Secret schema, so `-strict` would fail every encrypted file.
:::

Docs: kubeconform crdcatalog dryrun

## Day 5: Pre-commit hooks and a CI job
Goal: Run the checks before every commit and on every pull request, so a bad manifest can't merge.

:::note
**Outside reading needed today: none,** with one thing to look up: whether your GitHub plan can *enforce* a required check on a private repository (step 5 explains how to tell). Everything else is on this page.
:::

### Learn (20 min)

#### The problem: a check nobody runs is no check
You have `ci/validate.sh`. Now it has to run without you remembering. There are two places to run it, and they do different jobs.

#### Place 1: a pre-commit hook, the smoke alarm in your kitchen
**pre-commit** (the tool you've used since week 1 for gitleaks) runs checks on your machine every time you type `git commit`. If a check fails, the commit doesn't happen. It's fast feedback, seconds after the mistake.

But it's *your* smoke alarm: you can take the battery out. `git commit --no-verify` skips every hook. A fresh clone has no hooks until someone runs `pre-commit install`. So a hook is a **convenience**, not a **control**.

#### Place 2: a CI job, the building inspector
**CI** (continuous integration) runs the same checks on a clean machine every time a pull request is opened or updated. GitHub's version is **GitHub Actions**: you put a **workflow** file in `.github/workflows/`, and GitHub starts a fresh Ubuntu virtual machine (a **runner**), checks out your code, runs your steps, and shows a green tick or red cross on the pull request. Nobody can skip it from their laptop.

The final piece is to make a red cross *block* the merge. On GitHub that's **branch protection** or a **ruleset** on `main` that says "require a pull request" and "require the `validate` check to pass". Then the inspector's verdict is binding.

```text
edit --> git commit --(pre-commit hook: fast, skippable)--> push branch
     --> open PR --(GitHub Actions: clean machine, not skippable)--> green? --> merge allowed --> Argo CD / Flux apply
```

#### One script, two callers
Keep the logic in the `ci/` scripts and make both the hook and the workflow just *call* them. If the checks lived in two places, they'd drift apart and one day the hook would pass what CI fails (or the reverse).

#### Reading a workflow file
```yaml .github/workflows/validate.yaml, annotated
name: validate                       # shown in the Actions tab
on:
  pull_request:                      # run when a PR is opened or updated...
    branches: [main]                 # ...if it targets main
permissions:
  contents: read                     # the job's token can only read the repo: least privilege
jobs:
  validate:                          # the job name: this is the check name you require later
    runs-on: ubuntu-latest           # a fresh GitHub-hosted Ubuntu VM
    steps:
      - uses: actions/checkout@v4    # a ready-made step that clones your repo
        with:
          fetch-depth: 0             # full history, so gitleaks can scan the PR's commits
      - name: Validate manifests
        run: ci/validate.sh          # a shell step; a non-zero exit makes the job red
```

`uses:` runs a ready-made action from GitHub's marketplace; `run:` runs shell commands. A step that exits non-zero fails the job.

#### A third check: no plain Secrets
gitleaks looks for things that *look like* passwords. It can't know that a YAML file with `kind: Secret` and no `sops:` block is plain. A tiny script can: any file containing a top-level `kind: Secret` must also contain a top-level `sops:` line. SealedSecrets have `kind: SealedSecret`, so they don't match.

One exception: Argo CD's pinned `install.yaml` contains a few *empty* Secrets that Argo CD fills in itself. The hook excludes that file by name.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Hook | A script git runs at a moment such as "before commit" |
| `--no-verify` | Skip the hooks for one commit |
| CI | Running checks automatically on a clean machine for every change |
| Workflow | A YAML file in `.github/workflows/` describing when and what to run |
| Runner | The fresh machine GitHub starts to run a job |
| Required check | A check that must be green before GitHub allows a merge |
| Branch protection / ruleset | GitHub settings that enforce rules on `main` |

### Do
1. **Write the plain-Secret checker.**
   ```bash ci/no-plain-secrets.sh
   #!/bin/bash
   # Fail if any YAML file given as an argument holds a Secret that isn't SOPS-encrypted.
   rc=0
   for f in "$@"; do
     if grep -qE '^kind: Secret[[:space:]]*$' "$f" && ! grep -q '^sops:' "$f"; then
       echo "plain Secret: $f"; rc=1
     fi
   done
   exit $rc
   ```
   ```bash
   chmod +x ci/no-plain-secrets.sh
   git ls-files '*.yaml' '*.yml' | grep -v 'argocd/install.yaml' | xargs ci/no-plain-secrets.sh; echo "exit code: $?"
   ```
   You should see `exit code: 0`. If a file is listed, open it: either it's a real plain Secret (seal or encrypt it, as on Days 2 and 3) or another vendored manifest with empty Secrets (add it to the exclusions in step 2 and in the workflow).

2. **Add both checks as local hooks.** Edit `.pre-commit-config.yaml` so it reads:
   ```yaml .pre-commit-config.yaml
   repos:
     - repo: https://github.com/gitleaks/gitleaks
       rev: v8.30.1          # keep the version you pinned in week 1, or update it
       hooks:
         - id: gitleaks
     - repo: local            # hooks that run scripts from this repo
       hooks:
         - id: validate-manifests
           name: kubeconform on rendered kustomizations
           entry: ci/validate.sh
           language: system       # use the tools already installed on this machine
           pass_filenames: false  # the script checks the whole repo, not just staged files
           files: \.(yaml|yml)$   # only run when a YAML file is staged
         - id: no-plain-secrets
           name: no unencrypted Secret manifests
           entry: ci/no-plain-secrets.sh
           language: system
           files: \.ya?ml$
           exclude: ^clusters/lab-k3s/argocd/install\.yaml$
   ```
   ```bash
   pre-commit install && pre-commit run --all-files
   ```
   You should see three lines, each ending in `Passed`:
   ```text Expected output, roughly
   Detect hardcoded secrets.................................................Passed
   kubeconform on rendered kustomizations...................................Passed
   no unencrypted Secret manifests..........................................Passed
   ```
   `Failed` prints the script's output underneath; fix what it says and run again.

3. **Write the workflow.** Create `.github/workflows/validate.yaml` from the annotated version, plus install steps and the two other checks. The full file is in the reference below; type it, putting in the kubeconform version you installed on Day 4. Then push and open a pull request:
   ```bash
   git add . && git commit -m "feat: pre-commit hooks and ci validation"
   git push -u origin phase-07/week-29-secrets-checks
   gh pr create --fill --base main --draft
   gh pr checks --watch
   ```
   You should see the `validate` check go from `pending` to `pass` in a minute or two. `--draft` marks the pull request as not ready; you'll keep using it until Day 6. If it fails, open the log of the failed step and read its last lines:
   ```bash
   gh run view --log-failed
   ```
   A `command not found` means an install step is wrong; a kubeconform error means CI found something your machine didn't (often a file you forgot to commit).

4. **Make the check required, if your plan allows.** In the repository on GitHub: Settings, then Rules (rulesets) or Branches (branch protection), add a rule for `main` that requires a pull request and requires the status check `validate`. Check from the command line:
   ```bash
   gh api repos/{owner}/{repo}/rulesets --jq '.[].name'
   gh api repos/{owner}/{repo}/branches/main/protection --jq '.required_status_checks.contexts' 2>&1 | head -3
   ```
   `gh` fills in `{owner}` and `{repo}` itself. You should see your ruleset's name, or `["validate"]` from the protection call. If GitHub says the feature needs an upgrade, or the API answers `Upgrade to GitHub Pro or make this repository public`, your plan can't enforce rules on a private repo. That's fine for a homelab: the check still runs and shows red, you just have to respect it yourself. Write which case you're in into `notes/week-29.md`.

5. **Break it on purpose.** On a throwaway branch, commit a plain Secret and a typo, first locally:
   ```bash
   git switch -c test/ci-catches
   kubectl create secret generic oops -n web --from-literal=K=v --dry-run=client -o yaml > apps/web/base/oops.yaml
   sed -i 's/^\(\s*\)replicas:/\1replica:/' apps/web/base/deployment.yaml
   git add . && git commit -m "test: should be refused"
   ```
   You should see `no unencrypted Secret manifests ... Failed` with `plain Secret: apps/web/base/oops.yaml`, and the kubeconform hook failing too. No commit was made. Now take the smoke alarm's battery out:
   ```bash
   git commit --no-verify -m "test: skipped hooks" && git push -u origin test/ci-catches
   gh pr create --fill --base main --title "test: CI should fail" && gh pr checks --watch
   ```
   The commit goes through locally, but the pull request's `validate` check goes red. That's why CI is the control. Clean up without merging:
   ```bash
   gh pr close --delete-branch
   git switch phase-07/week-29-secrets-checks && git branch -D test/ci-catches
   ```
   `gh pr close --delete-branch` closes the pull request and deletes the remote branch; the last line deletes your local copy.

:::details Stuck? Reference workflow (write yours first)
```yaml .github/workflows/validate.yaml
name: validate
on:
  pull_request:
    branches: [main]
permissions:
  contents: read
jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4     # v5 also exists; either works
        with:
          fetch-depth: 0
      - name: Install kubeconform
        run: |
          curl -sL https://github.com/yannh/kubeconform/releases/download/v0.7.0/kubeconform-linux-amd64.tar.gz \
            | sudo tar xz -C /usr/local/bin kubeconform
      - name: Install gitleaks
        run: |
          curl -sL https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz \
            | sudo tar xz -C /usr/local/bin gitleaks
      - name: Validate manifests
        run: ci/validate.sh
      - name: No plain Secrets
        run: git ls-files '*.yaml' '*.yml' | grep -v 'argocd/install.yaml' | xargs ci/no-plain-secrets.sh
      - name: Scan the PR's commits for secrets
        run: gitleaks git --log-opts="origin/${{ github.base_ref }}..HEAD" --redact
```
Use the versions you actually installed; the release pages show the current ones. `kubectl` is preinstalled on GitHub's Ubuntu runners at the time of writing; if a run says `kubectl: command not found`, add a step that installs it. Older gitleaks releases use `gitleaks detect` instead of `gitleaks git`.
:::

### Check yourself
:::details Why is the pre-commit hook not enough on its own?
Anyone can skip it with `--no-verify`, and a fresh clone has no hooks until `pre-commit install` runs. It's fast feedback, not enforcement.
:::

:::details What stops a pull request with a failing check from being merged in your repo?
A ruleset or branch protection rule on `main` that requires the `validate` check, if your plan supports it for private repos. Without one, only your own discipline stops it.
:::

:::details Why does the workflow call the same scripts as the hook?
So the local check and the CI check can never disagree. Change the script once and both use it.
:::

:::details Why doesn't the plain-Secret check flag SealedSecrets?
They have `kind: SealedSecret`, and the check only matches a line that is exactly `kind: Secret`.
:::

Docs: precommit ghactions gleaks

## Day 6 (weekend): A secrets audit and the rebuild keys
Goal: Scan the whole history for secrets, rotate anything that leaked, and update the rebuild procedure with the keys it now needs. Allow about 3 hours.

:::note
**Outside reading needed today: none.** Each task below says what it practises and has a worked answer you can open after trying it yourself.
:::

### Learn (15 min)

#### Deleted is not gone
Git is a time machine. Every commit is kept, and every clone has the whole history. If a password was committed in week 3 and deleted in week 4, it's still there: `git log -p` shows it to anyone who has ever cloned the repo, and to GitHub. So:

- **A secret that was ever committed is leaked.** Treat it as known to the world.
- **The fix is rotation**: change the password, revoke the token, make a new key. Once the old value no longer works, it doesn't matter who has it.
- **Rewriting history** (tools like `git filter-repo`) removes the value from *your* copy and GitHub's, but not from clones others already made. It's tidying up after the fix, never the fix.

Today's hooks only check *new* commits. Nothing has looked at the past yet. `gitleaks git` scans every commit in the history.

#### Reading a gitleaks finding

```text A finding, roughly
Finding:     password: REDACTED
Secret:      REDACTED
RuleID:      generic-api-key        # which pattern matched
Entropy:     4.1                    # how random the string looks
File:        phase-01-foundations/week-01/db/secret.yaml
Line:        8
Commit:      3f2a9c1...             # where it entered history
Fingerprint: 3f2a9c1...:phase-01-foundations/week-01/db/secret.yaml:generic-api-key:8
```

For each finding, decide: **real** (rotate it now) or **false positive** (a placeholder like `change-me`, a public key, a SealedSecret blob). False positives go into a `.gitleaksignore` file at the repo root, one **fingerprint** per line, so they stop being reported. `--redact` hides the value in the output, which matters when you paste output into notes.

#### What a rebuild now needs that isn't in git
After this week, git holds everything except the keys that unlock it:

```text
outside git (back up off the host)        in git (encrypted or plain)
- Sealed Secrets key backup        --->   SealedSecrets for lab-k3s
- lab-kubeadm age key              --->   *.enc.yaml for lab-kubeadm
- your personal age key            --->   (editing the *.enc.yaml files)
- GitHub access (your account)     --->   the repo itself, flux bootstrap
```

Week 30 tests this list for real. Today you make sure every item exists, opens, and has written restore steps.

### Do
Each task has a time box. Work on your own first, then open the worked answers after the list.

1. **History scan (40 min).** Scan every commit, then triage the findings:
   ```bash
   cd ~/k8s-lab
   gitleaks git --redact
   ```
   You should see a summary at the end such as `INF 214 commits scanned.` then either `INF no leaks found` or `WRN leaks found: N` with a block per finding. For each finding write one line in `notes/week-29.md`: commit, file, real or false positive, and what you did. Rotate every real one. Add false positives to `.gitleaksignore` and rerun until it's clean.

2. **Check every key backup opens (30 min).** For each key in the Learn diagram, prove the off-host copy exists and is readable, not just the copy in your home directory:
   ```bash
   head -c 200 ~/sealed-secrets-key-backup.yaml; echo
   grep -c 'tls.key' ~/sealed-secrets-key-backup.yaml
   grep 'public key' ~/.config/sops/age/lab-kubeadm.txt ~/.config/sops/age/keys.txt
   gh auth status
   ```
   You should see the start of a YAML file (`apiVersion: v1` and `items:`), a count of 1 or more, your two `age1...` public keys, and `Logged in to github.com`. Then do the same from the off-host copy (plug in the USB stick, or open the password manager attachment) and compare. Refresh the Sealed Secrets backup now with the Day 1 command if the controller has renewed its key since.

3. **Write the restore steps (30 min).** In `notes/rebuild.md`, write the exact secrets steps for week 30, in order, with a check after each. Try it before opening the answer.

4. **Explain it in the README (20 min).** Add a short "Secrets" section to `README.md`: which cluster uses which tool, where the keys are kept (say "off the host", not the exact place), and the rule: *never commit a plain Secret; the hook and CI will stop you.*

5. **Break it on purpose (10 min).** Try to commit something that looks like a GitHub token:
   ```bash
   echo "token=ghp_$(openssl rand -hex 18)" > leak.txt
   git add leak.txt && git commit -m "test: fake token"
   ```
   You should see the gitleaks hook `Failed` with a finding whose `RuleID` is something like `github-pat`, and no commit is made. The pattern `ghp_` plus 36 characters is how GitHub personal access tokens look, so gitleaks flags it even though it's random. Clean up:
   ```bash
   git rm --cached leak.txt && rm leak.txt
   ```

6. **Merge the week (20 min).** The draft pull request from Day 5 is still open. Push the rest, mark it ready, watch CI and merge:
   ```bash
   git add . && git commit -m "notes: week 29 secrets and checks" && git push
   gh pr ready && gh pr checks --watch && gh pr merge --merge
   git switch main && git pull
   ```
   You should see `validate` pass, then the merge. Argo CD and Flux pick up `main`; check that everything is Synced/Ready:
   ```bash
   argocd app list
   flux --context lab-kubeadm get kustomizations
   ```

:::details Worked answer: triaging the history scan
Typical findings in this course's repo: a `change-me` password from week 6's notes (false positive in the sense that it was never a real password, but if you ever used it on a real database, rotate it), a public SSH key or age public key (false positive), a VM user data file from week 23 with a real password hash (real: change the VM user's password). Add each false positive's `Fingerprint:` line to `.gitleaksignore`:
```text .gitleaksignore
# week 6 notes: placeholder password, never used for real
3f2a9c1...:notes/week-06.md:generic-api-key:12
```
gitleaks accepts `#` comment lines in this file in the versions I know; if yours complains, remove the comments and keep the explanation in `notes/week-29.md` instead. Then run the scan again; it should end with `no leaks found`:
```bash
gitleaks git --redact
```
:::

:::details Worked answer: the secrets part of notes/rebuild.md
Here are the commands in order, each followed by its check:

```bash
# lab-k3s secrets (after K3s is installed, before Argo CD syncs anything)

# 1. Restore the sealing key
kubectl apply -f ~/sealed-secrets-key-backup.yaml
# check: this lists the key(s)
kubectl -n kube-system get secret -l sealedsecrets.bitnami.com/sealed-secrets-key

# 2. Start the controller (week 30 Day 2 shows how), or restart it if it is already
#    running so it loads the restored key
kubectl -n kube-system delete pod -l app.kubernetes.io/name=sealed-secrets
# check: the controller log says it found existing keys rather than generating a new one
kubectl -n kube-system logs deploy/sealed-secrets-controller --tail 20

# 3. After Argo CD is installed
kubectl apply -f clusters/lab-k3s/argocd/repo-credential.sealed.yaml
# check: the repo shows as Successful
argocd repo list
```

```bash
# lab-kubeadm secrets (before flux bootstrap)

# 1. The namespace Flux will live in
kubectl --context lab-kubeadm create namespace flux-system

# 2. The age key Flux decrypts with
kubectl --context lab-kubeadm -n flux-system create secret generic sops-age --from-file=age.agekey=$HOME/.config/sops/age/lab-kubeadm.txt
# check: the Secret exists
kubectl --context lab-kubeadm -n flux-system get secret sops-age
```

If applying the key backup fails with `resourceVersion should not be set on objects to be created`, remove the `resourceVersion`, `uid` and `creationTimestamp` lines from a copy of the backup and apply that copy.
:::

:::details Stuck? Reference rebuild key list
| Input | Where it is kept | Used for |
|---|---|---|
| Sealed Secrets key backup | off the host | restored before Argo CD syncs on lab-k3s |
| `lab-kubeadm.txt` age key | off the host | `sops-age` Secret in `flux-system` |
| personal age key (`keys.txt`) | off the host | reading and editing encrypted files |
| GitHub access | your account | cloning, `flux bootstrap`, deploy keys |
:::

### Check yourself
:::details Why is deleting a leaked password in a new commit not enough?
The old commit still has it, in every clone and on GitHub. Only rotating the password makes the leaked value useless.
:::

:::details Which keys does the rebuild need that aren't in git, and where are they?
The Sealed Secrets key backup, the lab-kubeadm age key, your personal age key, and GitHub access. All backed up off the host (where exactly is your answer).
:::

:::details Can a pull request with a plain Secret reach `main` now?
The hook stops it locally, and CI marks the pull request red. If your plan enforces the required check, GitHub blocks the merge; if not, only you do.
:::

:::details What goes into `.gitleaksignore`, and why not just delete the finding?
The fingerprint of each confirmed false positive. You can't delete a finding from history, and ignoring by fingerprint silences only that one, so new real leaks are still caught.
:::

Docs: gleaks sealed sops

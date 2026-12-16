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

### What you'll have by Sunday
- Sealed Secrets on lab-k3s, managed by Argo CD, with your app secrets committed as SealedSecrets and the controller's key backed up.
- SOPS and age on lab-kubeadm, with Flux decrypting `*.enc.yaml` files at apply time.
- `ci/validate.sh`, run by a pre-commit hook and by a GitHub Actions workflow on every pull request.

## Day 1: Secrets in git, and installing Sealed Secrets
Goal: Understand the options for secrets in git, and install the Sealed Secrets controller on lab-k3s through Argo CD.

### Learn (25 min)
- A Kubernetes Secret is base64-encoded, not encrypted. Committing one is the same as committing the password. gitleaks (from week 2) catches some of these, but not all.
- Sealed Secrets: a controller in the cluster holds a private key; the `kubeseal` CLI encrypts a Secret with the controller's public key into a `SealedSecret`, which is safe to commit. Only that cluster's controller can decrypt it and create the Secret.
- SOPS with age: you encrypt the values in a YAML file with an age public key; the file stays readable apart from the values. Whoever has the age private key can decrypt, which can be a person or, with Flux, the cluster at apply time.
- Either way, the decryption key is now the crown jewel. Lose it and every encrypted secret in the repo is unreadable; leak it and every secret is exposed. Back it up outside git and outside the cluster.

### Do
1. Start the branch and find what's still created by hand:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-07/week-29-secrets-checks
   grep -rn "create secret" notes/ README.md | head -20
   kubectl --context lab-k3s get secrets -A --field-selector type=Opaque | grep -v -E 'argocd|kube-system'
   ```
2. Add the Sealed Secrets controller as an Argo CD Application in `lab-infra`, from the chart repository `https://bitnami.github.io/sealed-secrets` at a pinned version, into `kube-system`, with release name `sealed-secrets-controller` (the name `kubeseal` looks for by default). Merge it and check:
   ```bash
   argocd app get sealed-secrets
   kubectl -n kube-system get pods -l app.kubernetes.io/name=sealed-secrets
   ```
3. Install `kubeseal` at the matching version from the project's releases and fetch the public certificate:
   ```bash
   kubeseal --version
   kubeseal --fetch-cert > ~/sealed-secrets-lab-k3s.pem
   ```
4. Back up the controller's private key now, outside the repo, and store it somewhere you'd still have if the host died (an encrypted USB stick, a password manager attachment):
   ```bash
   kubectl -n kube-system get secret -l sealedsecrets.bitnami.com/sealed-secrets-key -o yaml > ~/sealed-secrets-key-backup.yaml
   chmod 600 ~/sealed-secrets-key-backup.yaml
   ```
5. Break it on purpose (thinking only): write in `notes/week-29.md` what happens in week 30 if you rebuild lab-k3s and forget to restore this key before Argo CD syncs your SealedSecrets.
6. Commit: `git add . && git commit -m "feat: sealed secrets controller via argo cd"`.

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
    repoURL: https://bitnami.github.io/sealed-secrets
    chart: sealed-secrets
    targetRevision: 2.22.0        # pin the chart version you tested
    helm:
      releaseName: sealed-secrets-controller
  destination:
    server: https://kubernetes.default.svc
    namespace: kube-system
  syncPolicy:
    automated: {prune: false, selfHeal: true}
```
Add the chart repository to the `lab-infra` project's `sourceRepos`.
:::

### Check yourself
- Why is a base64-encoded Secret in git a leak?
- Who can decrypt a SealedSecret, and who can decrypt a SOPS file?
- Where did you put the controller key backup, and would you still have it if the host's disk died?

Docs: sealed secconcept gleaks

## Day 2: Seal your lab-k3s secrets
Goal: Replace every hand-made Secret on lab-k3s with a SealedSecret in git, and understand scopes and rotation.

### Learn (20 min)
- `kubeseal` reads a Secret manifest and writes a SealedSecret. Create the input with `kubectl create secret ... --dry-run=client -o yaml`, so the plain Secret never touches the cluster or the disk for long.
- By default a SealedSecret is `strict`: it can only be decrypted with the same name and namespace it was sealed for. `namespace-wide` and `cluster-wide` scopes relax that. Strict is the safe default.
- The controller renews its sealing key periodically and keeps old keys, so old SealedSecrets still decrypt. Rotating the secret itself (the password) is your job: seal a new value and change the app.

### Do
1. Seal the database secret for `db`, and delete the hand-made one only after the sealed one has synced:
   ```bash
   kubectl create secret generic db-secret -n db --from-literal=POSTGRES_PASSWORD="$(openssl rand -base64 24)" \
     --dry-run=client -o yaml | kubeseal --format yaml > apps/db/overlays/lab-k3s/db-secret.sealed.yaml
   grep -c POSTGRES_PASSWORD apps/db/overlays/lab-k3s/db-secret.sealed.yaml
   ```
   Add the file to the overlay's `kustomization.yaml`. A new password means the database must be changed to match; for the lab, reset the database's user password to the new value with `psql`, or recreate the StatefulSet's data if it doesn't matter.
2. Seal `notes-db` and `fedora1-userdata` in `vms` the same way (`--from-file` for the user data), add them to their kustomizations, and remove the `.gitignore` entries that kept the plain files out.
3. Merge through a pull request and check the controller created the Secrets: `kubectl -n vms get sealedsecrets,secrets`, `kubectl -n kube-system logs deploy/sealed-secrets-controller --tail 20`.
4. Seal the Argo CD repository credential too (`argocd.argoproj.io/secret-type: repository` label in the Secret), so a rebuild only needs the sealing key. Note the order problem: Argo CD can't sync it until it can read the repo, so the procedure applies this one file by hand.
5. Break it on purpose: copy `db-secret.sealed.yaml`, change `metadata.name` to `db-secret-copy`, and apply it. Read the controller's error (strict scope). Delete it.
6. Run gitleaks over the whole working tree (`pre-commit run gitleaks --all-files`) and check no plain secret remains. Commit: `git add . && git commit -m "feat: sealed secrets for lab-k3s apps"`.

### Check yourself
- Why did renaming the SealedSecret make it fail to decrypt?
- Which secret has to be applied by hand during a rebuild, and why?
- How would you rotate the database password from git?

Docs: sealed sec

## Day 3: SOPS and age with Flux on lab-kubeadm
Goal: Encrypt secrets for lab-kubeadm with SOPS and age, and let Flux decrypt them when it applies.

### Learn (25 min)
- age is a simple encryption tool with small keys: `age-keygen` writes a private key file and prints the public key (`age1...`).
- SOPS encrypts the values in YAML, JSON or env files, leaving keys and structure readable, so diffs still make sense. `.sops.yaml` at the repo root holds creation rules: which paths use which keys, and `encrypted_regex: ^(data|stringData)$` to encrypt only the secret parts of Kubernetes manifests.
- Flux's kustomize-controller decrypts SOPS files during apply if the Kustomization has `decryption.provider: sops` and a Secret holding the age private key. The decrypted values exist only in the cluster.
- Encrypt to more than one key (yours and the cluster's) so you can still edit the file if the cluster's key is lost, and the cluster can decrypt without your key.

### Do
1. Install the tools (from Rocky's repositories or EPEL if packaged, otherwise the projects' release binaries), and create a key for lab-kubeadm:
   ```bash
   age-keygen -o ~/.config/sops/age/lab-kubeadm.txt
   grep 'public key' ~/.config/sops/age/lab-kubeadm.txt
   sops --version
   ```
   Also create a personal key (`~/.config/sops/age/keys.txt`) and back both up with the sealing key.
2. Give Flux the cluster key:
   ```bash
   kubectl --context lab-kubeadm -n flux-system create secret generic sops-age \
     --from-file=age.agekey=$HOME/.config/sops/age/lab-kubeadm.txt
   ```
3. Write `.sops.yaml` with a rule for `clusters/lab-kubeadm/.*\.enc\.yaml` and `apps/.*/overlays/lab-kubeadm/.*\.enc\.yaml` that encrypts to both public keys. Then create and encrypt a secret for web on lab-kubeadm:
   ```bash
   kubectl create secret generic web-token -n web --from-literal=TOKEN="$(openssl rand -hex 16)" \
     --dry-run=client -o yaml > apps/web/overlays/lab-kubeadm/web-token.enc.yaml
   sops --encrypt --in-place apps/web/overlays/lab-kubeadm/web-token.enc.yaml
   head -20 apps/web/overlays/lab-kubeadm/web-token.enc.yaml
   ```
4. Add `decryption` to the `web` Flux Kustomization, add the file to the overlay, merge, and check the Secret exists with the right value:
   ```bash
   flux get kustomizations web
   kubectl --context lab-kubeadm -n web get secret web-token -o jsonpath='{.data.TOKEN}' | base64 -d; echo
   sops --decrypt apps/web/overlays/lab-kubeadm/web-token.enc.yaml | grep TOKEN
   ```
5. Break it on purpose: encrypt a second file to your personal key only, add it, and merge. Read the decryption error in `flux get kustomizations` and `flux events`. Re-encrypt with both keys (`sops updatekeys` after fixing `.sops.yaml`).
6. Commit: `git add . && git commit -m "feat: sops and age for lab-kubeadm via flux"`.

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
- What part of a SOPS-encrypted Secret stays readable in git, and why is that useful?
- Why encrypt to two age keys?
- Where do the decrypted values exist, and where don't they?

Docs: sops age fluxsops

## Day 4: Validate manifests before they merge
Goal: Write one script that renders every overlay and checks it with kubeconform, including your custom resources.

### Learn (20 min)
- `kubeconform` validates manifests against the Kubernetes OpenAPI schemas, offline and fast. `-strict` rejects unknown fields (the typo `replica:` that kubectl would silently ignore on some paths), and `-summary` prints counts.
- Custom resources (Istio, KubeVirt, Argo CD, Flux, Gateway API) need their schemas too. The community CRDs catalog publishes JSON schemas for many of them, used with an extra `-schema-location`; anything still missing can be skipped with `-ignore-missing-schemas` while you add it.
- `kubectl apply --dry-run=server` is the most complete check, because the real API server and its admission webhooks validate it, but it needs a cluster. Use kubeconform everywhere and server dry runs where you have the cluster.
- Render first: validate what Kustomize produces, not the raw files, because overlays change things.

### Do
1. Install kubeconform from its releases into `~/.local/bin` and check it: `kubeconform -v`.
2. Write `ci/validate.sh`: find every folder with a `kustomization.yaml` (skipping Flux's own `flux-system` if it fails to render alone), run `kubectl kustomize` on it, and pipe the result to kubeconform with `-strict -summary`, the default schemas and the CRDs catalog. Exit non-zero on any failure.
3. Run it and fix what it finds. Expect a few real problems in older folders.
   ```bash
   chmod +x ci/validate.sh && ci/validate.sh
   ```
4. Add a server-side dry run for the clusters you can reach, as a separate optional script `ci/dry-run.sh <context> <path>`, and run it against `apps/vms` on lab-k3s and `apps/bookinfo/overlays/lab-kubeadm` on lab-kubeadm. Add `istioctl analyze -f` for the Bookinfo routing folder.
5. Break it on purpose: in a test branch, change `replicas` to `replica` in the web base, and put a VirtualMachine with `runStrategy: Allways` in `apps/vms`. Run `ci/validate.sh` and see both caught (the second only if the KubeVirt schema is found; note it if not). Discard the branch.
6. Commit: `git add . && git commit -m "feat: manifest validation script"`.

:::details Stuck? Reference solution (write yours first)
```bash ci/validate.sh
#!/bin/bash
# Render every kustomization in the repo and validate it with kubeconform.
set -uo pipefail
CATALOG='https://raw.githubusercontent.com/datreeio/CRDs-catalog/main/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json'
fail=0
while IFS= read -r k; do
  dir=$(dirname "$k")
  case "$dir" in *flux-system*) continue ;; esac
  echo "== $dir"
  if ! kubectl kustomize "$dir" > /tmp/rendered.yaml 2>/tmp/kerr; then
    cat /tmp/kerr; fail=1; continue
  fi
  kubeconform -strict -summary -ignore-missing-schemas \
    -schema-location default -schema-location "$CATALOG" /tmp/rendered.yaml || fail=1
done < <(find apps clusters -name kustomization.yaml -not -path '*/charts/*' | sort)
exit $fail
```
SealedSecrets and SOPS files validate as their kinds; SOPS adds a `sops:` field to Secrets, which `-strict` rejects. Either skip `*.enc.yaml` files in strict mode (render those overlays without `-strict`) or validate them with `sops --decrypt` piped in, if you have the key locally.
:::

### Check yourself
- What does `-strict` catch that plain validation doesn't?
- Why validate the rendered output rather than the files?
- What does a server-side dry run check that kubeconform can't?

Docs: kubeconform crdcatalog dryrun

## Day 5: Pre-commit hooks and a CI job
Goal: Run the checks before every commit and on every pull request, so a bad manifest can't merge.

### Learn (20 min)
- pre-commit runs hooks on staged files before each commit. You've had gitleaks there since week 2; a local hook can run `ci/validate.sh` too. Hooks on your machine are easy to skip (`--no-verify`), so they're a convenience, not a control.
- A CI job on every pull request is the control: the same script runs on a clean machine, and the result shows on the pull request. With branch protection or rulesets requiring the check, a red result blocks the merge. Check what your GitHub plan allows for private repositories.
- Keep the logic in `ci/validate.sh` and call it from both places, so local and CI checks can't drift apart.

### Do
1. Add a local hook and a check that no plain Secret is committed:
   ```yaml .pre-commit-config.yaml
   repos:
     - repo: https://github.com/gitleaks/gitleaks
       rev: v8.30.1          # keep your pinned version, or update it
       hooks:
         - id: gitleaks
     - repo: local
       hooks:
         - id: validate-manifests
           name: kubeconform on rendered kustomizations
           entry: ci/validate.sh
           language: system
           pass_filenames: false
           files: \.(yaml|yml)$
         - id: no-plain-secrets
           name: no unencrypted Secret manifests
           entry: bash -c 'for f in "$@"; do if grep -q "^kind: Secret" "$f" && ! grep -q "^sops:" "$f"; then echo "plain Secret: $f"; exit 1; fi; done' --
           language: system
           files: \.ya?ml$
           exclude: \.sealed\.yaml$
   ```
   ```bash
   pre-commit install && pre-commit run --all-files
   ```
2. Write `.github/workflows/validate.yaml`: on `pull_request`, check out the repo, install kubeconform and gitleaks at pinned versions, run `ci/validate.sh`, and run gitleaks over the pull request's changes.
3. Open a pull request with the workflow and watch it run: `gh pr checks --watch`.
4. Protect `main` if your plan allows: require the `validate` check to pass and require a pull request. Check with `gh api repos/{owner}/{repo}/branches/main/protection` or the repository's rules page.
5. Break it on purpose: push a branch with a plain Secret and a `replica:` typo, open a pull request, and see the check fail. Try `git commit --no-verify` locally to see why the CI check matters. Close the pull request without merging and delete the branch.
6. Commit: `git add . && git commit -m "feat: pre-commit hooks and ci validation"`.

:::details Stuck? Reference solution (write yours first)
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
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - name: Install kubeconform
        run: |
          curl -sL https://github.com/yannh/kubeconform/releases/download/v0.8.0/kubeconform-linux-amd64.tar.gz | sudo tar xz -C /usr/local/bin kubeconform
      - name: Install gitleaks
        run: |
          curl -sL https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz | sudo tar xz -C /usr/local/bin gitleaks
      - name: Validate manifests
        run: ci/validate.sh
      - name: Scan for secrets
        run: gitleaks git --log-opts="origin/${{ github.base_ref }}..HEAD" --redact
```
Pin the versions you tested; check the release pages for current ones. `kubectl` is preinstalled on GitHub's Ubuntu runners; if it isn't when you read this, add a step to install it. Older gitleaks releases use `gitleaks detect` instead of `gitleaks git`.
:::

### Check yourself
- Why is the pre-commit hook not enough on its own?
- What stops a pull request with a failing check from being merged in your repo?
- Why does the workflow call the same script as the hook?

Docs: precommit ghactions gleaks

## Day 6 (weekend): A secrets audit and the rebuild keys
Goal: Scan the whole history for secrets, rotate anything that leaked, and update the rebuild procedure with the keys it now needs. Allow about 3 hours.

### Learn (10 min)
- A secret that was ever committed is leaked, even if a later commit removed it: it's in the history and in every clone. The fix is to rotate it (change the password); rewriting history is optional extra hygiene, not the fix.
- After this week, the rebuild needs three things that aren't in git: the Sealed Secrets key, the age keys, and access to GitHub. Everything else comes from the repo.

### Do
1. Scan the full history: `gitleaks git --redact` (or `gitleaks detect` on older versions). For each finding, decide whether it's real; rotate anything real and add a short note in `notes/week-29.md`. Add false positives to a `.gitleaksignore` file with a comment.
2. Check that the key backups exist, are readable, and are stored somewhere outside the host. Restore-test the Sealed Secrets key into a scratch namespace's worth of thinking: write the exact commands for week 30 (apply the key Secret, restart the controller) in `notes/rebuild.md`.
3. Update `notes/rebuild.md` so the secrets steps are: restore the sealing key on lab-k3s, create `sops-age` on lab-kubeadm, apply the sealed repo credential, then let the GitOps tools do the rest.
4. Update the README with how secrets work in this repo, and the rule "never commit a plain Secret; the hook and CI will stop you".
5. Commit, push, open a pull request (watch the CI check pass) and merge:
   ```bash
   git add . && git commit -m "notes: week 29 secrets and checks" && git push -u origin phase-07/week-29-secrets-checks
   gh pr create --fill --base main && gh pr checks --watch && gh pr merge --merge
   git switch main && git pull
   ```

### Check yourself
- Did the history scan find anything, and what did you do about it?
- Which keys does the rebuild need that aren't in git, and where are they?
- Can a pull request with a plain Secret reach `main` now?

Docs: gleaks sealed sops

---
week: 21
phase: 5
title: Break/fix and upgrades
short: Break/fix and upgrades
cluster: lab-kubeadm
branch: phase-05/week-21-breakfix-upgrade
summary: Write mesh break/fix scenarios (a conflicting policy, a wrong host, an unlabelled namespace) and fix them. Upgrade Istio with a canary control plane revision.
lede: You write a script that breaks the mesh in realistic ways and practise fixing each break against the clock. Then you upgrade Istio with a second control plane revision and move the data plane across with tags. On the weekend you pass the phase 5 gate from git and tag it.
links: analyze ambupg canary ica
---
This is the last week of phase 5. The gate is on Day 6: "Deploy a multi-service app in the mesh with mTLS and an authorisation policy, canary a new version with weighted routing, and find and fix a broken mesh configuration using `istioctl`, all from manifests in git."

### What you'll have by Sunday
- `drills/istio/breakfix.sh` with at least six scenarios, each with a reset.
- Istio running on a new control plane revision, with the old one removed, and the procedure in `notes/istio-upgrade.md`.
- The tag `phase-05-complete` on `main`.

## Day 1: Write the break/fix script
Goal: Write a script that applies the three classic mesh faults, and a reset that removes them, so you can practise on demand.

### Learn (20 min)
- Most mesh outages come from configuration, not software: a policy that contradicts another, a route that names the wrong host so it never applies, or a workload that isn't in the mesh when a policy expects it to be.
- AuthorizationPolicy evaluation order: CUSTOM, then DENY, then ALLOW. A matching DENY always wins over an ALLOW, and once any ALLOW policy applies to a workload, requests that match none of the ALLOW rules are denied.
- A route attached to the wrong host is silently ignored: the old behaviour carries on, with no error at request time. `istioctl analyze` and the route's `status` are where it shows up.
- With mesh-wide STRICT mTLS, a client in a namespace that isn't enrolled sends plaintext and is refused, even if a policy names its identity: it has no identity until it's in the mesh.
- **How to learn this:**
  - **Anchor:** Practise faults deliberately: a script that breaks and a script that resets.
  - **Inspect or break:** After each break, run your runbook and `istioctl analyze -A`.
  - **Recall:** Name the three classic mesh faults and their first symptom.
  - **Log and link:** Log new faults in `notes/mistakes.md`. Day 2 adds harder ones against a clock.

### Do
1. Start the branch and restore the week 17 policies so there's something to break:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-05/week-21-breakfix-upgrade
   kubectl apply -f apps/bookinfo/policies/       # your week 17 folder
   drills/istio/matrix.sh                         # all as expected before you start
   ```
2. Write `drills/istio/breakfix.sh` with a `case` per scenario and a `reset` that undoes all of them. Start with three:
   - `conflict`: a DENY policy on `reviews` for GET from `productpage` that contradicts the ALLOW.
   - `wronghost`: an HTTPRoute canary whose `parentRefs` names Service `review` instead of `reviews`.
   - `unlabelled`: namespace `frontend` with a `curl` client that a policy allows by identity, but the namespace isn't enrolled in ambient.
3. Make the script print only "broken: scenario N" so the name doesn't give the fault away when you pick at random later (`breakfix.sh random`).
4. Test each scenario: break, see the symptom, run `reset`, see it recover. Run `istioctl analyze -A` after each break and note what it reports.
5. Commit: `git add drills && git commit -m "drill: istio break/fix scenarios"`.

:::details Stuck? Reference solution (write yours first)
```bash drills/istio/breakfix.sh
#!/bin/bash
# Usage: breakfix.sh conflict|wronghost|unlabelled|random|reset
set -euo pipefail
S=${1:?scenario}
if [ "$S" = random ]; then
  S=$(printf 'conflict\nwronghost\nunlabelled\n' | shuf -n1)
fi
case "$S" in
  conflict)
    kubectl apply -f - >/dev/null <<'EOF'
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: reviews-hardening
  namespace: default
spec:
  targetRefs:
    - {kind: Service, group: "", name: reviews}
  action: DENY
  rules:
    - from:
        - source:
            principals: ["cluster.local/ns/default/sa/bookinfo-productpage"]
      to:
        - operation:
            methods: ["GET"]
EOF
    ;;
  wronghost)
    kubectl apply -f - >/dev/null <<'EOF'
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: reviews
  namespace: default
spec:
  parentRefs:
    - {group: "", kind: Service, name: review, port: 9080}
  rules:
    - backendRefs:
        - {name: reviews-v3, port: 9080}
EOF
    ;;
  unlabelled)
    kubectl create namespace frontend --dry-run=client -o yaml | kubectl apply -f - >/dev/null
    kubectl -n frontend apply -f ~/istio-1.32.*/samples/curl/curl.yaml >/dev/null
    kubectl apply -f - >/dev/null <<'EOF'
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: productpage-frontend
  namespace: default
spec:
  targetRefs:
    - {kind: Service, group: "", name: productpage}
  action: ALLOW
  rules:
    - from:
        - source:
            principals: ["cluster.local/ns/frontend/sa/curl"]
EOF
    echo "task: frontend/curl must reach productpage"
    ;;
  reset)
    kubectl delete authorizationpolicy reviews-hardening productpage-frontend --ignore-not-found >/dev/null
    kubectl delete httproute reviews --ignore-not-found >/dev/null
    kubectl delete namespace frontend --ignore-not-found >/dev/null
    echo "reset done"; exit 0
    ;;
  *) echo "unknown scenario"; exit 1 ;;
esac
echo "broken: scenario $(printf '%s' "$S" | cksum | cut -c1-4)"
```
The fix for `unlabelled` is to enrol the namespace: `kubectl label ns frontend istio.io/dataplane-mode=ambient`. The `wronghost` route reports an unresolved parent in its status, and traffic carries on as before, so a canary "does nothing".
:::

### Check yourself
- Why does the DENY policy win, even though an ALLOW policy explicitly allows the same call?
- Where do you see that an HTTPRoute is attached to a parent that doesn't exist?
- Why doesn't naming `frontend/curl` in a policy help until the namespace is enrolled?

Docs: authz analyze gwhttp

## Day 2: More scenarios, against the clock
Goal: Add three harder scenarios and fix random breaks in under ten minutes each, using the runbook from week 20.

### Learn (15 min)
- Under time pressure, follow the same order every time: what's the symptom, is the workload in the mesh, does `analyze` complain, did the proxy get the configuration, what do the access logs say.
- Some faults combine Kubernetes and Istio: a Service port change, a missing label on a pod, a ServiceAccount the policies don't know. Istio's tools show the symptoms; Kubernetes' tools show the cause.
- **How to learn this:**
  - **Anchor:** Speed comes from a fixed diagnostic order, not from guessing.
  - **Inspect or break:** Random faults with a timer; note which command found each.
  - **Recall:** Fix three random faults in under ten minutes each.
  - **Log and link:** Log slow diagnoses in `notes/mistakes.md`. Day 3 starts the upgrade.

### Do
1. Add three scenarios to the script, with their resets:
   - `waypointsa`: delete the L4 rule that lets the waypoint's identity reach pods, so all L7-routed traffic fails.
   - `routeclash`: apply a VirtualService and an HTTPRoute for `ratings` at the same time with different destinations.
   - `wrongsa`: change the `reviews-v3` Deployment to use a new ServiceAccount `reviews-canary`, so the `ratings` policy refuses it.
2. Add them to the `random` list. Then run ten random rounds: break, start a timer, fix, run `matrix.sh`, run `reset`, write the time and cause in `notes/week-21.md`.
3. For each fix, write which command first pointed at the cause.
4. Break it on purpose, harder: run two random scenarios at once and fix both.
5. Commit: `git add . && git commit -m "drill: more istio scenarios and times"`.

:::details Stuck? Answers for the new scenarios
- `waypointsa`: the symptom is that every request to a service behind the waypoint fails at connection level, but direct L4 traffic still works. `istioctl ztunnel-config policies` shows the remaining L4 policies and the ztunnel logs show RBAC denials from the waypoint's identity. Fix: restore the ALLOW for `cluster.local/ns/default/sa/waypoint`.
- `routeclash`: behaviour is undefined, so you see either destination or a mix. `istioctl analyze` may warn; listing both kinds (`kubectl get vs,httproute`) shows the clash. Fix: delete one, as week 18's rule says.
- `wrongsa`: only `reviews-v3` gets no stars (ratings unavailable); v1 shows no stars anyway and v2 works, so it looks intermittent. The `ratings` access log or ztunnel log shows a denied principal `.../sa/reviews-canary`. Fix: set the ServiceAccount back, or add the new identity to the policy if the change was intended.
:::

### Check yourself
- What was your slowest fix, and what would have found it faster?
- Why does `wrongsa` look like an intermittent fault from the browser?
- Which scenarios can `istioctl analyze` catch, and which can it not?

Docs: ambdebug wpdebug analyze

## Day 3: Plan the canary upgrade and install a second revision
Goal: Understand revisions and tags, run the precheck, and install a new istiod revision beside the current one.

### Learn (25 min)
- A canary upgrade runs a second control plane, a revision, next to the first. Each revision is a separate `istiod` Deployment with its own name. Revisions are meant to be immutable: you install a new one rather than changing an old one.
- A tag is a movable pointer to a revision. Namespaces, gateways and waypoints use `istio.io/rev=<tag>` (or nothing, which means the `default` tag), and you upgrade them by moving the tag. Rolling back is moving it back.
- In ambient mode only istiod, waypoints and gateways can be canaried. The docs say Istio CNI can't be canaried even with revisions, and an in-place ztunnel upgrade briefly disrupts ambient traffic on each node. The control plane must be upgraded before CNI and ztunnel, within one minor version.
- Your cluster runs the latest Istio 1.32 patch. If a newer patch exists when you do this, upgrade to it. If not, install the same version under a new revision name: the steps are the same, which is what you're here to learn. Check the upgrade notes for your target version before starting.
- **How to learn this:**
  - **Anchor:** A revision is a second istiod; a tag is a movable pointer to a revision.
  - **Inspect or break:** `istioctl tag list`, `kubectl get mutatingwebhookconfigurations -L istio.io/rev,istio.io/tag`, and `istioctl x precheck`.
  - **Recall:** Explain revision versus tag in two sentences.
  - **Log and link:** Log the reused-revision error in `notes/mistakes.md`. Day 4 moves the data plane.
- **Tutorial (optional):** [Upgrade with Helm](https://istio.io/latest/docs/ambient/upgrade/helm/). Go to: Organize your tags and revisions. Why: gives the project's recommended tag and revision layout for ambient upgrades. About 15 min.

### Do
1. Record the starting state and run the precheck with the new istioctl:
   ```bash
   helm list -n istio-system
   kubectl get mutatingwebhookconfigurations -L istio.io/rev,istio.io/tag
   istioctl tag list
   istioctl version
   istioctl x precheck
   ```
2. Choose names and write them in `notes/istio-upgrade.md`:
   ```bash
   export NEW=1.32.1                  # your target version; use the current one if no newer patch
   export REVISION=1-32-1             # revision names use dashes
   helm repo update istio
   ```
3. Upgrade the CRDs, then install the new control plane beside the old one, with the same values:
   ```bash
   cd ~/k8s-lab/clusters/lab-kubeadm/istio
   helm upgrade istio-base istio/base -n istio-system --version $NEW
   helm install istiod-$REVISION istio/istiod -n istio-system --version $NEW \
     -f istiod-values.yaml --set revision=$REVISION --wait
   kubectl -n istio-system get deploy -l app=istiod -L istio.io/rev
   ```
4. Check nothing has moved yet: `istioctl proxy-status` shows the waypoint and gateway still connected to the old istiod, and Bookinfo works.
5. Break it on purpose (and learn from it): try `helm install` the new revision a second time with a different value. Read the error, and note why revision names should never be reused.
6. Commit the procedure so far: `git add . && git commit -m "notes: istio canary upgrade, part 1"`.

**Break/fix.** Step 5 above: install the same revision name twice with different values.

:::details Break/fix answer (try it first)
Helm refuses (release already exists), or if you force it you change a revision that proxies already use. Revisions are immutable: choose a new name for every change.
:::

### Check yourself
- What's the difference between a revision and a tag?
- Which ambient components can't be canaried, and what does that mean for your maintenance window?
- Why must the control plane be upgraded before ztunnel and CNI?

Docs: ambupg canary

## Day 4: Move the data plane and remove the old revision
Goal: Upgrade CNI and ztunnel, move waypoints and gateways to the new revision by moving the tag, roll back once, and remove the old control plane.

### Learn (20 min)
- Order from the docs: CNI in place, then ztunnel, then move tags for waypoints and gateways, then delete the old control plane when you're sure you won't roll back.
- Moving a tag upgrades every waypoint and gateway that uses it in one step. The docs do it with `helm template ... -s templates/revision-tags-mwc.yaml | kubectl apply -f -`; `istioctl tag set` does the same for istioctl-managed tags. Use one method consistently.
- Your first install had no revision name, so its istiod is the default revision and its Helm release may own the `default` tag's webhook. Check ownership before you delete the old release, or you can delete the tag with it.
- **How to learn this:**
  - **Anchor:** Order matters: CNI, ztunnel, then waypoints and gateways by moving the tag, then remove the old istiod.
  - **Inspect or break:** A traffic loop in another terminal, `istioctl proxy-status`, and webhook ownership before deleting a release.
  - **Recall:** State the upgrade order and which part cannot be canaried.
  - **Log and link:** Log each disruption you saw in `notes/mistakes.md`. Day 5 rehearses the gate.
- **Tutorial (optional):** [Canary Upgrades](https://istio.io/latest/docs/setup/upgrade/canary/). Go to: Stable revision labels. Why: explains how a revision tag lets you move workloads by moving the tag, though the page is written for sidecars. About 15 min.

### Do
1. Upgrade CNI and ztunnel in place, watching traffic in another terminal (`while true; do curl -s -o /dev/null -w '%{http_code}\n' -m 2 http://$GW/productpage; sleep 0.5; done`):
   ```bash
   helm upgrade istio-cni istio/cni -n istio-system --version $NEW -f cni-values.yaml --wait
   helm upgrade ztunnel istio/ztunnel -n istio-system --version $NEW -f ztunnel-values.yaml --set revision=$REVISION --wait
   kubectl -n istio-system get ds -o wide
   ```
2. Move the `default` tag to the new revision, then check what changed:
   ```bash
   helm template istiod istio/istiod -s templates/revision-tags-mwc.yaml --version $NEW \
     --set revisionTags="{default}" --set revision=$REVISION -n istio-system | kubectl apply -f -
   istioctl tag list
   kubectl get pods -l gateway.networking.k8s.io/gateway-name -o wide     # waypoint and gateway restart
   istioctl proxy-status                                                  # now on the new istiod
   ```
3. Roll back once: point the tag at the old revision (`--set revision=default` if your first install had no revision name; check `istioctl tag list` for the real name), confirm the proxies move back, then move the tag forward again.
4. Before deleting the old control plane, check who owns each webhook:
   ```bash
   kubectl get mutatingwebhookconfigurations -o custom-columns=NAME:.metadata.name,RELEASE:.metadata.annotations.meta\\.helm\\.sh/release-name,TAG:.metadata.labels.istio\\.io/tag
   helm delete istiod -n istio-system
   istioctl tag list                  # if the default tag disappeared, re-run step 2
   ```
5. Verify end to end: `istioctl version` shows one control plane version, `istioctl analyze -A` is clean, `drills/istio/matrix.sh` passes, and Kiali shows a green graph. Update `install.sh` to use the revision name, so a rebuild matches what's running.
6. Finish `notes/istio-upgrade.md` with every command in order and how long traffic was disrupted at each step. Commit: `git add . && git commit -m "feat: istio upgraded with canary revision"`.

**Break/fix.** Move the tag to the new revision, then back, and watch your traffic loop.

:::details Break/fix answer (try it first)
Waypoints and gateways restart onto the new istiod and the loop shows a short blip or none. Moving the tag back returns them. Deleting the old release before checking webhook ownership can remove the tag's webhook with it, leaving new pods uninjected.
:::

### Check yourself
- Which step caused a disruption in your traffic loop, and how long was it?
- How do you roll back the waypoints after moving the tag?
- Why did you check webhook ownership before `helm delete istiod`?

Docs: ambupg canary helm

## Day 5: Gate rehearsal
Goal: Rehearse every part of the gate on a fresh namespace from git, and fix whatever doesn't rebuild cleanly.

### Learn (10 min)
- The gate needs four things, all from git: a multi-service app in the mesh with mTLS, an authorisation policy, a weighted canary, and a broken configuration found and fixed with `istioctl`.
- A rehearsal in a new namespace finds the manifests that only worked because something was left over in `default`.
- **How to learn this:**
  - **Anchor:** Rehearse the gate on a fresh namespace until nothing needs a manual step.
  - **Inspect or break:** Run `breakfix.sh` against `gate` and fix with `istioctl` only.
  - **Recall:** Redo the whole gate without notes.
  - **Log and link:** Log every manual step in `notes/mistakes.md`. Day 6 is the real gate.

### Do
1. Make the Bookinfo manifests namespace-agnostic if they aren't: Kustomize `base/` plus an overlay that sets the namespace and the enrolment labels. Create an overlay for namespace `gate`.
2. Apply it: `kubectl apply -k apps/bookinfo/overlays/gate`. Check every pod is in the mesh (`istioctl ztunnel-config workloads | grep gate`), the waypoint is ready, and requests through a Gateway in `gate` work.
3. Apply the policies and a 90/10 canary for `reviews` from the overlay, and prove both: the matrix script (adapted for the namespace) and the split script.
4. Have `breakfix.sh` break the `gate` namespace (add a namespace argument to your script if it's hard-coded), then find and fix it with `istioctl` only, writing down the commands you used.
5. Delete the namespace and repeat steps 2 to 4 once more without looking at notes. Fix anything in the repo that needed a manual step.
6. Commit: `git add . && git commit -m "feat: bookinfo overlays for gate rehearsal"`.

**Break/fix.** Step 4 above: break the `gate` namespace and fix it with `istioctl` only.

:::details Break/fix answer (try it first)
Run `istioctl analyze -n gate`, then `istioctl ztunnel-config workloads` and `istioctl waypoint list`. Fix the manifest in git and re-apply. If you needed `kubectl edit`, commit that change back to git.
:::

### Check yourself
- Did anything need a manual step that isn't in git? What did you change?
- How long did the full rehearsal take?
- Which part of the gate are you least confident about?

Docs: kust analyze shift

## Day 6 (weekend): Phase 5 gate and tag
Goal: Pass the secure mesh gate from git, tag it, and decide about the ICA. Allow about 3 hours.

### Learn (10 min)
- Gate: "Deploy a multi-service app in the mesh with mTLS and an authorisation policy, canary a new version with weighted routing, and find and fix a broken mesh configuration using `istioctl`, all from manifests in git."
- Optional ICA, from the course plan: the Istio Certified Associate is a 120-minute exam of 15 to 20 hands-on tasks, with a 68% pass mark and a $250 fee according to current guides. Traffic management and security carry most of the weight. Check the exam page for the Istio version it uses, because an older announcement referred to 1.26.
- **How to learn this:**
  - **Anchor:** The gate proves you can deploy, secure, route and diagnose a mesh from git.
  - **Inspect or break:** Run the matrix, split and break-fix scripts on a clean namespace.
  - **Recall:** Say each gate requirement and the file that satisfies it.
  - **Log and link:** Log remaining gaps in `notes/mistakes.md`. Phase 6 starts with KubeVirt.

### Do
1. Start from a clean namespace: `kubectl delete ns gate --ignore-not-found`, then deploy the app with mTLS and policies from the repo, and prove denied requests are denied with the matrix.
2. Canary a new version with weighted routing from commits (10%, 50%, 100%), measuring after each step.
3. Run `drills/istio/breakfix.sh random` against `gate`, find the fault with `istioctl`, fix it in git if the fault is in a manifest, and confirm with the matrix and split scripts.
4. Tick the gate checklist on the phase 5 page. Then write `notes/week-21.md` and a phase 5 summary in `notes/phase-05.md`, and merge:
   ```bash
   git add . && git commit -m "notes: phase 5 gate passed" && git push -u origin phase-05/week-21-breakfix-upgrade
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   git tag -a phase-05-complete -m "Phase 5: secure mesh app gate passed" && git push origin phase-05-complete
   ```
5. Decide about the ICA: open the exam page, check the Istio version and the current domains, and write your decision and a date (or "not now") in `notes/phase-05.md`. If you're sitting it, plan two evenings a week of timed tasks from weeks 16 to 21 alongside phase 6.
6. Leave lab-kubeadm running with Istio installed: phase 6 runs on lab-k3s, but you'll return to lab-kubeadm for live migration in week 26 and for GitOps in week 28.

**Break/fix.** Run `breakfix.sh random` against `gate` and fix the result in git.

:::details Break/fix answer (try it first)
Follow your runbook order: gateway, waypoint, ztunnel, control plane. Fix the manifest in git, apply, then run the matrix and split scripts to confirm.
:::

### Check yourself
- Could someone else pass this gate from your repo and notes alone?
- Which mesh skill would you most like to practise again before using Istio for real?
- Is `phase-05-complete` on `origin` (`git ls-remote --tags origin`)?

Docs: ica ambupg analyze

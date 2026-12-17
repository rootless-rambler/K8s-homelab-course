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
This is the last week of phase 5. It has two halves. Days 1 and 2 turn last week's diagnosis skills into speed: you write a script that breaks the mesh in realistic ways, and practise fixing it against a clock. Days 3 and 4 teach the job every mesh operator does a few times a year: **upgrading Istio without an outage**, by running a second control plane next to the first and moving things across. Days 5 and 6 are the phase gate: "Deploy a multi-service app in the mesh with mTLS and an authorisation policy, canary a new version with weighted routing, and find and fix a broken mesh configuration using `istioctl`, all from manifests in git."

Each day has the usual shape: **Learn**, **Do** (with what you should see), **Check yourself**. The page was written for Istio 1.32. Upgrade procedures are exactly the kind of thing that changes between releases, so Day 3 asks you to read the official upgrade page for your version before you touch the cluster.

### This week's git habit
- Work on the branch `phase-05/week-21-breakfix-upgrade`, created on Day 1.
- Each day ends with a commit, for example `drill: istio break/fix scenarios`.
- Drills go in `drills/istio/`; the upgrade procedure in `notes/istio-upgrade.md`.
- Day 6 ends with a merge and the tag `phase-05-complete` on `main`.

### What you'll have by Sunday
- `drills/istio/breakfix.sh` with at least six scenarios, each with a reset.
- Istio running on a new control plane revision, with the old one removed, and the procedure in `notes/istio-upgrade.md`.
- The tag `phase-05-complete` on `main`.

## Day 1: Write the break/fix script
Goal: Write a script that applies the three classic mesh faults, and a reset that removes them, so you can practise on demand.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (20 min)

#### Why break things on purpose
Last week you diagnosed faults that the page set up for you, and you knew roughly what each one was. Real outages don't come with a hint. The skill you want is "something is wrong, I don't know what, find it calmly". The only way to practise that is to have faults applied **at random**, by a script, so you can't know which one you're facing. A fire drill works because nobody tells you which exit is blocked.

The script needs two halves: **break** (apply one fault) and **reset** (remove every fault, so you start clean next time). Writing the script also teaches you the faults, because you have to understand each one well enough to cause it.

#### Most mesh outages are configuration
Istio itself rarely crashes. What goes wrong is what people write: a policy that contradicts another, a route that names the wrong thing, a workload that isn't where a policy assumes it is. Today's three scenarios are the classic examples of each.

#### Fault 1: a policy that contradicts another
Recall how Istio decides on a request when several AuthorizationPolicies apply to the same workload. It checks them in a fixed order:

```text How a request is judged
1. CUSTOM policies (external checker)  → if one denies: DENIED
2. DENY policies                       → if any matches: DENIED (stop here)
3. ALLOW policies                      → if none exist for this workload: ALLOWED
                                         if one matches: ALLOWED
                                         otherwise: DENIED
```

So a DENY that matches always wins, however clearly an ALLOW policy permits the same request. Someone adds a "hardening" DENY, and a path that was working silently starts returning 403. Nothing is invalid, so `istioctl analyze` stays quiet. The evidence is in the 403s and in listing every policy that applies.

#### Fault 2: a route that names the wrong thing
An HTTPRoute for the mesh attaches to a Service through `parentRefs`. If the name there is wrong (`review` instead of `reviews`), the route attaches to nothing. There is no error at request time: traffic carries on exactly as before, so a canary "does nothing". The evidence is in the route's own **status**, which says whether each parent was accepted, and sometimes in `istioctl analyze`.

#### Fault 3: a client that isn't in the mesh
A policy can name `cluster.local/ns/frontend/sa/curl` as allowed. But that identity only exists if the `frontend` pod is in the mesh, because the identity comes from a certificate that ztunnel (or a sidecar) presents for it. A pod in a namespace that isn't enrolled sends plain text, which the mesh-wide STRICT mTLS refuses before any policy is checked. The evidence: a reset (`000`), not a 403, and `istioctl ztunnel-config workloads` showing the pod as `TCP` instead of `HBONE`.

#### Hiding the answer
If the script printed "broken: wronghost", you'd know the answer before you started. So it prints only a short code that's the same each time for the same scenario, plus, where the symptom isn't visible on its own, a **task** an operator might be given ("all `reviews` traffic should go to v3"). A short checksum of the scenario name makes the code: `printf '%s' wronghost | cksum` always gives the same number.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Break/fix drill | Practising diagnosis on faults applied deliberately |
| Reset | Undoing every fault so the next drill starts clean |
| Evaluation order | CUSTOM, then DENY, then ALLOW: a matching DENY always wins |
| Route status | Conditions the controller writes on an HTTPRoute saying whether it attached |
| `cksum` | A tool that prints a checksum: the same input always gives the same number |

### Do

1. **Start the branch and restore the week 17 policies.** Week 18 removed them so its test clients could work. Week 17 gave the policies folder a `kustomization.yaml`, so apply it with `-k` (with plain `-f` on that folder, kubectl would try to apply the `kustomization.yaml` itself as an object and fail):
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-05/week-21-breakfix-upgrade
   kubectl apply -k apps/bookinfo/policies/
   drills/istio/matrix.sh
   ```
   You should see your week 17 matrix exactly as you left it: gateway 200, other in-mesh clients 403 or 000 as you designed, `outside` 000. If something differs, fix that first. You need a known good starting point, or you can't tell a drill fault from an old one.

2. **Write the script.** Create `drills/istio/breakfix.sh` with a `case` for each scenario and a `reset`. Try writing it yourself from the descriptions above first; the reference is below. The three scenarios:
   - `conflict`: a DENY policy on `reviews` for GET from `productpage`, contradicting week 17's ALLOW.
   - `wronghost`: an HTTPRoute that should send all `reviews` traffic to `reviews-v3`, but whose `parentRefs` names Service `review`.
   - `unlabelled`: a namespace `frontend` with a `curl` client that a new policy allows to reach `productpage`, but the namespace isn't enrolled in ambient.

   Make it executable: `chmod +x drills/istio/breakfix.sh`.

3. **Test every scenario by name, with a known answer.** For each one: break, see the symptom, run `istioctl analyze -A`, reset, see it recover.
   ```bash
   drills/istio/breakfix.sh conflict
   curl -s http://$GW/productpage | grep -o 'Sorry, product reviews are currently unavailable'
   istioctl analyze -A
   drills/istio/breakfix.sh reset
   ```
   (Set `GW` as in week 20 if needed.) For `conflict` you should see the reviews error on every page load, and `analyze` reporting nothing: the configuration is valid, just contradictory. For `wronghost`, check the route's status:
   ```bash
   drills/istio/breakfix.sh wronghost
   drills/istio/split.sh
   kubectl get httproute reviews-v3-preview -o jsonpath='{range .status.parents[*]}{.parentRef.name}: {range .conditions[*]}{.type}={.status} {end}{"\n"}{end}'
   drills/istio/breakfix.sh reset
   ```
   `split.sh` is blocked by the restored week 17 policies (your matrix says whether `curl` may call `reviews`), so you may only see failures there; the route status is the real evidence. You should see the parent `review` with `Accepted=False` (or no status at all, which is just as telling). For `unlabelled`:
   ```bash
   drills/istio/breakfix.sh unlabelled
   kubectl -n frontend exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' -m 5 http://productpage.default:9080/productpage
   istioctl ztunnel-config workloads | grep frontend
   drills/istio/breakfix.sh reset
   ```
   You should see `000` (reset), and the `frontend` pod listed with protocol `TCP`. Before you reset, try the fix: `kubectl label ns frontend istio.io/dataplane-mode=ambient`, then repeat the call: `200` (if it's still denied, check your week 17 default-deny allows the waypoint to reach `productpage`).

4. **Test `random` and `reset`.** Run `drills/istio/breakfix.sh random` a few times and check the codes repeat for the same scenario, then `drills/istio/breakfix.sh reset` and `drills/istio/matrix.sh` to confirm the clean state.

5. **Commit.**
   ```bash
   git add drills && git commit -m "drill: istio break/fix scenarios"
   ```

:::details Stuck? Reference solution (write yours first)
```bash drills/istio/breakfix.sh
#!/bin/bash
# Usage: breakfix.sh conflict|wronghost|unlabelled|random|reset [namespace]
set -euo pipefail
S=${1:?scenario}
NS=${2:-default}                       # Day 5 uses this to break another namespace
if [ "$S" = random ]; then
  S=$(printf 'conflict\nwronghost\nunlabelled\n' | shuf -n1)
fi
case "$S" in
  conflict)
    kubectl apply -f - >/dev/null <<EOF
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: reviews-hardening
  namespace: $NS
spec:
  targetRefs:
    - {kind: Service, group: "", name: reviews}
  action: DENY
  rules:
    - from:
        - source:
            principals: ["cluster.local/ns/$NS/sa/bookinfo-productpage"]
      to:
        - operation:
            methods: ["GET"]
EOF
    ;;
  wronghost)
    kubectl apply -f - >/dev/null <<EOF
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: reviews-v3-preview
  namespace: $NS
spec:
  parentRefs:
    - {group: "", kind: Service, name: review, port: 9080}
  rules:
    - backendRefs:
        - {name: reviews-v3, port: 9080}
EOF
    echo "task: all reviews traffic in $NS should go to reviews-v3"
    ;;
  unlabelled)
    kubectl create namespace frontend --dry-run=client -o yaml | kubectl apply -f - >/dev/null
    kubectl -n frontend apply -f ~/istio-1.32.*/samples/curl/curl.yaml >/dev/null
    kubectl apply -f - >/dev/null <<EOF
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: productpage-frontend
  namespace: $NS
spec:
  targetRefs:
    - {kind: Service, group: "", name: productpage}
  action: ALLOW
  rules:
    - from:
        - source:
            principals: ["cluster.local/ns/frontend/sa/curl"]
EOF
    echo "task: frontend/curl must reach productpage.$NS"
    ;;
  reset)
    kubectl -n "$NS" delete authorizationpolicy reviews-hardening productpage-frontend --ignore-not-found >/dev/null
    kubectl -n "$NS" delete httproute reviews-v3-preview --ignore-not-found >/dev/null
    kubectl delete namespace frontend --ignore-not-found >/dev/null
    echo "reset done"; exit 0
    ;;
  *) echo "unknown scenario"; exit 1 ;;
esac
echo "broken: scenario $(printf '%s' "$S" | cksum | cut -c1-4)"
```
Notes on the script:
- `<<EOF` without quotes lets the shell fill in `$NS` inside the YAML. With `<<'EOF'` it would stay as the literal text `$NS`.
- The fault objects have their own names (`reviews-v3-preview`, not `reviews`), so a drill never overwrites your real week 18 route, and `reset` deletes only what the drill created.
- `set -euo pipefail` stops the script at the first failing command, so a typo can't leave a half-applied fault.
:::

### Check yourself

:::details Why does the DENY policy win, even though an ALLOW policy explicitly allows the same call?
DENY policies are evaluated before ALLOW policies. If any DENY matches, the request is denied immediately, and the ALLOW policies are never consulted.
:::

:::details Where do you see that an HTTPRoute is attached to a parent that doesn't exist?
In the route's `status.parents` conditions (`kubectl get httproute <name> -o yaml`): the parent is not `Accepted`, or there is no status for it at all. Traffic itself shows nothing, because the route simply never applies.
:::

:::details Why doesn't naming `frontend/curl` in a policy help until the namespace is enrolled?
The identity comes from a mesh certificate. Outside the mesh the pod has no certificate and sends plain text, which STRICT mTLS refuses before any authorisation policy is checked.
:::

:::details Why does the script print a code instead of the scenario name?
So the drill doesn't tell you the answer. You have to find the fault from symptoms and tools, which is the skill you're practising.
:::

Docs: authz analyze gwhttp

## Day 2: More scenarios, against the clock
Goal: Add three harder scenarios and fix random breaks in under ten minutes each, using the runbook from week 20.

:::note
**Outside reading needed today: none.**
:::

### Learn (15 min)

#### Speed comes from order, not from cleverness
Under time pressure people start guessing: "maybe it's the route... no, maybe the policy..." and jump between files. Guessing feels fast and is slow. What's actually fast is running the **same checks in the same order every time**, because each check rules out a whole layer and you never repeat yourself. A pilot with an engine warning doesn't improvise; they work down a checklist. Your runbook from week 20 is that checklist:

1. **Symptom**: what exactly fails? Which clients, which services, 403 or reset or 503?
2. **In the mesh?** `istioctl ztunnel-config workloads`: every pod involved `HBONE`?
3. **Valid config?** `istioctl analyze -A`.
4. **Did the proxy get it?** `istioctl proxy-config ...` on the waypoint; `ztunnel-config policies|services`.
5. **What do the logs say?** Waypoint access log (status and flag), ztunnel log (identities, denials).
6. **Kubernetes underneath?** ServiceAccounts, Services, ports, labels.

#### Today's harder scenarios
These three mix layers, which is what makes them hard:

**`waypointsa`: the waypoint's own identity is no longer allowed.** You learned in week 17 that once a waypoint is in the path, the destination's ztunnel sees the *waypoint* as the caller. If the L4 policy on `productpage` stops allowing the waypoint's identity, every request that goes through the waypoint is reset at L4. Your L7 rules look perfect and are never reached. Symptom: `000` (reset) instead of `403` for in-mesh callers, while the gateway, which goes direct, still works.

**`routeclash`: two routing APIs for one service.** A VirtualService and an HTTPRoute for `ratings` at the same time. Istio doesn't merge them in any order you should rely on; one wins, and which one is not something to depend on. Symptom: behaviour that doesn't match either file. Evidence: listing both kinds of object for the same host.

**`wrongsa`: a workload changes identity.** Someone switches `reviews-v3` to a new ServiceAccount `reviews-canary`. Its SPIFFE identity changes with it, and every policy that named `.../sa/bookinfo-reviews` no longer matches it. Only `v3` breaks, and because the canary spreads requests across versions, the browser sees it *sometimes*: it looks intermittent. Evidence: the denied principal in the access log or ztunnel log.

The lesson of all three: **Istio's tools show the symptom; the cause can be in Kubernetes objects** (a ServiceAccount, a policy edit). Read both.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Intermittent | Fails some of the time; often really "fails for one of several backends" |
| Principal | The SPIFFE identity a policy matches, from namespace and ServiceAccount |
| Time to diagnose | From "broken" to "I know the cause"; what the drill measures |

### Do

1. **Add the three scenarios to the script, with their resets.** Add these cases to `drills/istio/breakfix.sh`, add the names to the `random` list, and add the matching lines to `reset`. Check the `waypointsa` patch against your own week 17 policy first (`kubectl get authorizationpolicy productpage-ztunnel -o yaml`): the path to the principals list must match your file.
   ```bash drills/istio/breakfix.sh (new cases, add inside the case statement)
     waypointsa)
       # keep only the gateway in productpage's L4 allow list: the waypoint is no longer allowed
       kubectl -n "$NS" patch authorizationpolicy productpage-ztunnel --type=json -p \
         "[{\"op\":\"replace\",\"path\":\"/spec/rules/0/from/0/source/principals\",\"value\":[\"cluster.local/ns/$NS/sa/bookinfo-gateway-istio\"]}]" >/dev/null
       echo "task: in-mesh clients must reach productpage.$NS as before"
       ;;
     routeclash)
       kubectl apply -f - >/dev/null <<EOF
   apiVersion: networking.istio.io/v1
   kind: VirtualService
   metadata: {name: ratings-hotfix, namespace: $NS}
   spec:
     hosts: [ratings]
     http:
       - fault: {abort: {httpStatus: 500, percentage: {value: 100}}}
         route: [{destination: {host: ratings}}]
   ---
   apiVersion: gateway.networking.k8s.io/v1
   kind: HTTPRoute
   metadata: {name: ratings-v1-only, namespace: $NS}
   spec:
     parentRefs: [{group: "", kind: Service, name: ratings, port: 9080}]
     rules:
       - backendRefs: [{name: ratings-v1, port: 9080}]
   EOF
       ;;
     wrongsa)
       kubectl -n "$NS" create serviceaccount reviews-canary --dry-run=client -o yaml | kubectl apply -f - >/dev/null
       kubectl -n "$NS" set serviceaccount deploy/reviews-v3 reviews-canary >/dev/null
       ;;
   ```
   ```bash drills/istio/breakfix.sh (add to reset)
       kubectl apply -k ~/k8s-lab/apps/bookinfo/policies/ >/dev/null          # undoes waypointsa
       kubectl -n "$NS" delete virtualservice ratings-hotfix --ignore-not-found >/dev/null
       kubectl -n "$NS" delete httproute ratings-v1-only --ignore-not-found >/dev/null
       kubectl -n "$NS" set serviceaccount deploy/reviews-v3 bookinfo-reviews >/dev/null
       kubectl -n "$NS" delete serviceaccount reviews-canary --ignore-not-found >/dev/null
   ```
   The `waypointsa` patch is in double quotes so that `$NS` is filled in; the `\"` are literal quotes inside the JSON. The first `reset` line re-applies your policies from git, which is the honest way to undo any policy damage. Run each new scenario once by name and check its symptom appears and that `reset` clears it, as you did on Day 1.

2. **Ten random rounds against the clock.** For each round:
   ```bash
   drills/istio/breakfix.sh random      # note the time
   # ...diagnose and fix, using only your runbook order...
   drills/istio/matrix.sh               # confirm it's fixed
   drills/istio/breakfix.sh reset       # clean slate for the next round
   ```
   In `notes/week-21.md`, write one line per round: scenario code, the cause you found, minutes taken, and **which command first pointed at the cause**. Aim for under ten minutes each. If you blow past fifteen, stop, open the answers below for that scenario, and write down what you missed.

3. **Harder: two at once.** Run `drills/istio/breakfix.sh random` twice (it may pick the same one twice; run again until you have two different codes). Fix both. Two faults at once is realistic: the first fix doesn't make the symptom go away, which tempts you to undo a correct fix.

4. **Commit.**
   ```bash
   git add drills notes && git commit -m "drill: more istio scenarios and times"
   ```

:::details Stuck? Answers for the new scenarios
- **`waypointsa`**: in-mesh callers of `productpage` get `000` (reset) instead of `200` or `403`; the gateway still gets `200` because it doesn't pass through the waypoint. `kubectl -n istio-system logs ds/ztunnel --tail 50 | grep -i -E 'deny|rbac'` shows connections from `.../sa/waypoint` being denied; `istioctl ztunnel-config policies` shows the L4 policy without the waypoint principal. Fix: re-apply the policy from git (`kubectl apply -k apps/bookinfo/policies/`).
- **`routeclash`**: you see either every `ratings` call fail with 500 (the VirtualService won) or normal behaviour (the HTTPRoute won), or a mix, depending on the release. `istioctl analyze` may warn about the conflict; `kubectl get virtualservice,httproute` shows two objects for `ratings`. Fix: delete one. The rule from week 18 is one API per service.
- **`wrongsa`**: only requests that land on `reviews-v3` lose their ratings ("Ratings service is currently unavailable"); `v1` never shows stars and `v2` still works, so from the browser it looks intermittent. The waypoint access log (`kubectl logs deploy/waypoint --tail 30 | grep ratings`) shows `403` for those calls, or the ztunnel log shows a denied principal `.../sa/reviews-canary`. `kubectl get deploy reviews-v3 -o jsonpath='{.spec.template.spec.serviceAccountName}'` confirms it. Fix: set the ServiceAccount back, or, if the change was intended, add the new identity to the `ratings` policy in git.
:::

### Check yourself

:::details What was your slowest fix, and what would have found it faster?
Your own answer, from `notes/week-21.md`. Usually the slow ones are where you skipped a step of the order, for example reading YAML before checking the logs.
:::

:::details Why does `wrongsa` look like an intermittent fault from the browser?
Only one of the three `reviews` versions has the new identity, and the canary spreads requests across versions, so only some page loads hit the broken one.
:::

:::details Which scenarios can `istioctl analyze` catch, and which can't it?
It may catch `routeclash` and sometimes `wronghost`. It can't catch `conflict`, `waypointsa`, `wrongsa` or `unlabelled`, because each of those is valid configuration that does something you didn't intend. Logs and identity checks find those.
:::

:::details `curl` gets `000` from `productpage`, but the gateway gets `200`. Where do you look first?
At L4, for the hop that the gateway doesn't use: the waypoint. Check that the destination's L4 policy allows the waypoint's identity, using the ztunnel log and `istioctl ztunnel-config policies`.
:::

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

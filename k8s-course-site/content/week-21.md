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
An HTTPRoute for the mesh attaches to a Service through `parentRefs`. If the name there is wrong (`review` instead of `reviews`), the route attaches to nothing. There is no error at request time: traffic flows as if the route weren't there, so the Service spreads requests over every version and the change you meant to make "does nothing". You notice it only if you check where traffic actually goes. The evidence for *why* is in the route's own **status**, which says whether each parent was accepted, and sometimes in `istioctl analyze`.

#### Fault 3: a client that isn't in the mesh
A policy can name `cluster.local/ns/frontend/sa/curl` as allowed. But that identity only exists if the `frontend` pod is in the mesh, because the identity comes from a certificate that ztunnel (or a sidecar) presents for it. A pod in a namespace that isn't enrolled sends plain text, which the mesh-wide STRICT mTLS refuses before any policy is checked. The evidence: a reset (`000`), not a 403, and `istioctl ztunnel-config workloads` showing the pod as `TCP` instead of `HBONE`.

#### Hiding the answer
If the script printed "broken: wronghost", you'd know the answer before you started. So it prints only a short code that's the same each time for the same scenario, plus, where the symptom isn't visible on its own, a **task** an operator might be given ("`reviews` is pinned to v2: every page should show black stars"). A short checksum of the scenario name makes the code, and it always gives the same number for the same name. You can try it:

```bash
printf '%s' wronghost | cksum
```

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
   - `wronghost`: someone pins `reviews` to `reviews-v2` (black stars) while v3 is investigated. The script deletes week 18's canary route `reviews`, so nothing else can mask the fault, and applies a replacement HTTPRoute `reviews-pin-v2` whose `parentRefs` names Service `review`.
   - `unlabelled`: a namespace `frontend` with a `curl` client that a new policy allows to reach `productpage`, but the namespace isn't enrolled in ambient.

   Make it executable:

   ```bash
   chmod +x drills/istio/breakfix.sh
   ```

3. **Test every scenario by name, with a known answer.** For each one: break, see the symptom, run the analyzer (`istioctl analyze -A`, shown below), reset, see it recover.
   ```bash
   drills/istio/breakfix.sh conflict
   curl -s http://$GW/productpage | grep -o 'Sorry, product reviews are currently unavailable'
   istioctl analyze -A
   drills/istio/breakfix.sh reset
   ```
   (Set `GW` as in week 20 if needed.) For `conflict` you should see the reviews error on every page load, and `analyze` reporting nothing: the configuration is valid, just contradictory.

   For `wronghost` you need to see which `reviews` version serves real page loads. `split.sh` can't tell you: the restored week 17 policies don't let `curl` call `reviews` directly (your matrix says `403`). So measure what users see, the stars on the product page: v1 shows no stars, v2 black stars, v3 red stars. Write this script; Days 5 and 6 use it too:
   ```bash drills/istio/split-gw.sh
   #!/bin/bash
   # Usage: [NS=gate] drills/istio/split-gw.sh [count]   which reviews version served each page, via the ingress gateway
   NS=${NS:-default}; N=${1:-50}
   GW=$(kubectl -n $NS get svc bookinfo-gateway-istio -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
   for i in $(seq $N); do
     p=$(curl -s -m 5 http://$GW/productpage)
     if   echo "$p" | grep -q 'color="red"';   then echo "v3 (red stars)"
     elif echo "$p" | grep -q 'color="black"'; then echo "v2 (black stars)"
     else echo "v1 (no stars) or error"; fi
   done | sort | uniq -c
   ```
   ```bash
   chmod +x drills/istio/split-gw.sh && drills/istio/split-gw.sh 30
   ```
   You should see `30 v3 (red stars)`: week 18's canary, committed at 100% v3. If you get 30 "v1 or error", open one page (`curl -s http://$GW/productpage | grep -i star | head`) and check how your Bookinfo version marks the star colour, then adjust the two `grep` patterns. Now break it, measure, and read the routes and their status:
   ```bash
   drills/istio/breakfix.sh wronghost
   drills/istio/split-gw.sh 30
   kubectl get httproute
   kubectl get httproute reviews-pin-v2 -o jsonpath='{range .status.parents[*]}{.parentRef.name}: {range .conditions[*]}{.type}={.status} {end}{"\n"}{end}'
   ```
   The task says every page should show black stars, but you should see a mix of all three, roughly 10 each: with no route attached to `reviews`, the Service spreads requests over every version. `kubectl get httproute` lists `reviews-pin-v2` and no `reviews`, and its status shows the parent `review` with `Accepted=False` (or no status at all, which is just as telling: nothing accepted it). Before you reset, try the fix: point the route at the real Service, then check the status and the stars again:
   ```bash
   kubectl patch httproute reviews-pin-v2 --type=json -p '[{"op":"replace","path":"/spec/parentRefs/0/name","value":"reviews"}]'
   kubectl get httproute reviews-pin-v2 -o jsonpath='{range .status.parents[*]}{.parentRef.name}: {range .conditions[*]}{.type}={.status} {end}{"\n"}{end}'
   drills/istio/split-gw.sh 30
   drills/istio/breakfix.sh reset
   drills/istio/split-gw.sh 30
   ```
   You should see `reviews: Accepted=True ResolvedRefs=True` and `30 v2 (black stars)`; then, after the reset has deleted the pin and re-applied week 18's canary from git, `30 v3 (red stars)` again. For `unlabelled`:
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
    # replace week 18's canary, so no other route on reviews can mask the fault
    kubectl -n "$NS" delete httproute reviews --ignore-not-found >/dev/null
    kubectl apply -f - >/dev/null <<EOF
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: reviews-pin-v2
  namespace: $NS
spec:
  parentRefs:
    - {group: "", kind: Service, name: review, port: 9080}
  rules:
    - backendRefs:
        - {name: reviews-v2, port: 9080}
EOF
    echo "task: reviews in $NS is pinned to reviews-v2 while v3 is checked; every page should show black stars"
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
    kubectl -n "$NS" delete httproute reviews-pin-v2 --ignore-not-found >/dev/null
    kubectl apply -k ~/k8s-lab/apps/bookinfo/routing/ >/dev/null      # week 18's canary, as committed
    kubectl delete namespace frontend --ignore-not-found >/dev/null
    echo "reset done"; exit 0
    ;;
  *) echo "unknown scenario"; exit 1 ;;
esac
echo "broken: scenario $(printf '%s' "$S" | cksum | cut -c1-4)"
```
Notes on the script:
- `<<EOF` without quotes lets the shell fill in `$NS` inside the YAML. With `<<'EOF'` it would stay as the literal text `$NS`.
- The fault objects have their own names (`reviews-pin-v2`, not `reviews`), so `reset` deletes exactly what the drill created. The one real object a drill removes is week 18's `reviews` route: if it stayed, it would keep every page on red stars, and if you then fixed the pin, two routes would attach to `reviews` and the older one would win (the Gateway API's tie-break is oldest first), so the fix would seem to do nothing. `reset` deletes the pin *before* re-applying the canary from git, for the same reason.
- `set -euo pipefail` stops the script at the first failing command, so a typo can't leave a half-applied fault.
:::

### Check yourself

:::details Why does the DENY policy win, even though an ALLOW policy explicitly allows the same call?
DENY policies are evaluated before ALLOW policies. If any DENY matches, the request is denied immediately, and the ALLOW policies are never consulted.
:::

:::details Where do you see that an HTTPRoute is attached to a parent that doesn't exist?
In the route's `status.parents` conditions (`kubectl get httproute <name> -o yaml`): the parent is not `Accepted`, or there is no status for it at all. Traffic only tells you *that* the route isn't applying (in `wronghost`, stars of every colour instead of all black), because requests carry on as if it didn't exist; the status tells you *why*.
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

**`waypointsa`: the waypoint's own identity is no longer allowed.** You learned in week 17 that once a waypoint is in the path, the destination's ztunnel sees the *waypoint* as the caller. If the L4 policy on `productpage` stops allowing the waypoint's identity, every request that goes through the waypoint is reset at L4. Your L7 rules look perfect and are never reached. Symptom: `503` instead of `200` for in-mesh callers (the waypoint gets the reset and answers 503, as in week 17 Day 3), while the gateway, which goes direct, still works.

**`routeclash`: two routing APIs for one service.** A VirtualService and an HTTPRoute for `ratings` at the same time. Istio doesn't merge them in any order you should rely on; one wins, and which one is not something to depend on. Symptom: behaviour that doesn't match either file. Evidence: listing both kinds of object for the same host.

**`wrongsa`: a workload changes identity.** Someone switches `reviews-v3` to a new ServiceAccount `reviews-canary`. Its SPIFFE identity changes with it, and every policy that named `.../sa/bookinfo-reviews` no longer matches it. Only `v3` breaks. With week 18's canary at 100% v3 that's every page load; when traffic is spread across versions, the browser sees it only *sometimes*, so it looks intermittent. Evidence: the denied principal in the access log or ztunnel log.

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
   drills/istio/split-gw.sh 30          # ...and, if the task was about routing, that it's met
   drills/istio/breakfix.sh reset       # clean slate for the next round
   ```
   In `notes/week-21.md`, write one line per round: scenario code, the cause you found, minutes taken, and **which command first pointed at the cause**. Aim for under ten minutes each. If you blow past fifteen, stop, open the answers below for that scenario, and write down what you missed.

3. **Harder: two at once.** Run `drills/istio/breakfix.sh random` twice (it may pick the same one twice; run again until you have two different codes). Fix both. Two faults at once is realistic: the first fix doesn't make the symptom go away, which tempts you to undo a correct fix.

4. **Commit.**
   ```bash
   git add drills notes && git commit -m "drill: more istio scenarios and times"
   ```

:::details Stuck? Answers for the new scenarios
- **`waypointsa`**: in-mesh callers of `productpage` get `503` instead of `200` (the waypoint's onward hop is reset at L4, and the waypoint answers 503); the gateway still gets `200` because it doesn't pass through the waypoint. `kubectl -n istio-system logs ds/ztunnel --tail 50 | grep -i -E 'deny|rbac'` shows connections from `.../sa/waypoint` being denied; `istioctl ztunnel-config policies` shows the L4 policy without the waypoint principal. Fix: re-apply the policy from git (see the command under this list).
- **`routeclash`**: you see either every `ratings` call fail with 500 (the VirtualService won) or normal behaviour (the HTTPRoute won), or a mix, depending on the release. `istioctl analyze` may warn about the conflict; `kubectl get virtualservice,httproute` shows two objects for `ratings`. Fix: delete one. The rule from week 18 is one API per service.
- **`wrongsa`**: only requests that land on `reviews-v3` lose their ratings ("Ratings service is currently unavailable"). With the canary at 100% v3 that's every page; with traffic spread across versions, `v1` never shows stars and `v2` still works, so from the browser it looks intermittent. The waypoint access log (`kubectl logs deploy/waypoint --tail 30 | grep ratings`) shows `403` for those calls, or the ztunnel log shows a denied principal `.../sa/reviews-canary`. `kubectl get deploy reviews-v3 -o jsonpath='{.spec.template.spec.serviceAccountName}'` confirms it. Fix: set the ServiceAccount back, or, if the change was intended, add the new identity to the `ratings` policy in git.
To re-apply the policies from git (the fix for `waypointsa`):

```bash
kubectl apply -k apps/bookinfo/policies/
```

:::

### Check yourself

:::details What was your slowest fix, and what would have found it faster?
Your own answer, from `notes/week-21.md`. Usually the slow ones are where you skipped a step of the order, for example reading YAML before checking the logs.
:::

:::details When does `wrongsa` look like an intermittent fault from the browser?
When traffic is spread across versions. Only `reviews-v3` has the new identity, so only the page loads it serves break. With the canary at 100% v3, every page breaks.
:::

:::details Which scenarios can `istioctl analyze` catch, and which can't it?
It may catch `routeclash` and sometimes `wronghost` (the route's own status always gives that one away: no accepted parent). It can't catch `conflict`, `waypointsa`, `wrongsa` or `unlabelled`, because each of those is valid configuration that does something you didn't intend. Logs and identity checks find those.
:::

:::details `curl` gets `503` from `productpage`, but the gateway gets `200`. Where do you look first?
At L4, for the hop that the gateway doesn't use: the waypoint. Check that the destination's L4 policy allows the waypoint's identity, using the ztunnel log and `istioctl ztunnel-config policies`.
:::

Docs: ambdebug wpdebug analyze

## Day 3: Plan the canary upgrade and install a second revision
Goal: Understand revisions and tags, run the precheck, and install a new istiod revision beside the current one.

:::note
**Outside reading needed today:** the Istio page **"Upgrade with Helm"** for ambient mode (istio.io → Docs → Ambient mode → Upgrade → Upgrade with Helm; it's the `ambupg` link at the bottom of this day), plus the **upgrade notes** for the version you're upgrading to (istio.io → News → Release announcements → your version → "Upgrade notes"). Read them at step 3, for one reason: upgrade procedures and chart details change between releases, and this page was written for 1.32. You're checking three things: the order of steps, the exact Helm commands and values (especially `revision` on the `ztunnel` chart and the name of the revision-tag template), and any "before you upgrade" warnings. Everything else, including what the words mean, is taught below. Allow 20 minutes.
:::

### Learn (25 min)

#### The problem: you can't stop the mesh to upgrade it
Every request in `default` goes through ztunnel, and L7 traffic through the waypoint. Both are configured by istiod. If you upgrade istiod in place and the new version has a problem, *every* proxy is talking to a broken control plane at once, and there's no quick way back. You want to try the new version on a small part of the mesh first, and be able to switch back in seconds: a canary, exactly like week 18's, but for Istio itself.

#### Revisions: two control planes side by side
A **revision** is a complete, separately named istiod. You install the new version as a *new* Deployment, say `istiod-1-32-1`, next to the old `istiod`. Both run at once. Each proxy (waypoint, gateway, ztunnel) is connected to exactly one of them. Nothing moves until you move it.

Analogy: a restaurant opening a second kitchen. The old kitchen keeps serving while the new one is fitted out and tested. Then tables are moved to the new kitchen a section at a time. If the new kitchen's food is bad, those tables go back to the old one. Only when everyone is happy is the old kitchen closed. (Where it breaks down: in ambient, two pieces of the "kitchen" can't be duplicated, see below.)

Revisions are meant to be **immutable**: once proxies use revision `1-32-1`, you don't change it. A different version or different settings means a new revision name. That way "revision X" always means one exact thing, and rolling back to it is safe.

#### Tags: a movable sign pointing at a revision
If every waypoint and namespace named a revision directly (`istio.io/rev=1-32-1`), every upgrade would mean relabelling everything. Instead you use a **tag**: a name like `default` or `prod-stable` that *points at* a revision. Things refer to the tag; you upgrade them all by moving the tag.

```text
before:  tag "default" ──► revision "default" (istiod, 1.32.0)       waypoint, gateway use "default"
install: tag "default" ──► revision "default"  |  revision "1-32-1" (istiod-1-32-1) idle, nothing uses it
move:    tag "default" ──────────────────────────► revision "1-32-1"  waypoint, gateway restart onto it
rollback: move the tag back.
```

Under the hood a tag is a `MutatingWebhookConfiguration` labelled `istio.io/tag=<name>` and `istio.io/rev=<revision>`; istiod looks at these to decide which Gateways (waypoints and ingress gateways) it manages. Anything with no `istio.io/rev` label uses the `default` tag, which is your whole cluster today.

#### What can and can't be canaried in ambient mode
| Component | Canary possible? | How it's upgraded |
|---|---|---|
| istiod | Yes | New revision beside the old one |
| Waypoints and gateways | Yes | Move the tag; their pods restart onto the new istiod |
| Istio CNI node agent | **No** | In place (`helm upgrade`), one node at a time |
| ztunnel | **No** | In place; each node's ztunnel restarts, which can briefly interrupt ambient connections on that node |

And the order the docs give: **control plane first**, then CNI, then ztunnel, then waypoints and gateways, then remove the old control plane. The control plane must be at least as new as the data plane, and the gap should be at most one minor version, because a newer istiod knows how to talk to older proxies, but not the other way round.

#### Choosing the target
Your cluster runs a 1.32 patch. If a newer 1.32 patch exists, upgrade to it. If not, install the **same** version under a new revision name: every step is identical, which is what you're here to practise. Revision names can't contain dots, so `1.32.1` becomes `1-32-1`.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Canary upgrade | Run the new control plane beside the old one and move proxies across gradually |
| Revision | One complete, named istiod installation (`istiod-1-32-1`) |
| Tag | A movable name (`default`) that points at a revision |
| In-place upgrade | Replace a component with the new version directly, no side-by-side |
| Precheck | `istioctl x precheck`: checks the cluster is ready for an install or upgrade |
| CRDs | Istio's resource definitions, installed by the `istio/base` chart; upgraded first |

### Do
1. **Record the starting state.** Start the upgrade notes file and capture what's there now:
   ```bash
   cd ~/k8s-lab
   { echo '# Istio canary upgrade'; echo; echo '## Before'; echo '```'; \
     helm list -n istio-system; istioctl version; istioctl tag list; \
     kubectl get mutatingwebhookconfigurations -L istio.io/rev,istio.io/tag; echo '```'; } > notes/istio-upgrade.md
   cat notes/istio-upgrade.md
   ```
   You should see something like:
   ```text
   NAME        NAMESPACE     REVISION  STATUS    CHART           APP VERSION
   istio-base  istio-system  1         deployed  base-1.32.0     1.32.0
   istio-cni   istio-system  1         deployed  cni-1.32.0      1.32.0
   istiod      istio-system  1         deployed  istiod-1.32.0   1.32.0
   ztunnel     istio-system  1         deployed  ztunnel-1.32.0  1.32.0
   client version: 1.32.0
   control plane version: 1.32.0
   data plane version: 1.32.0 (7 proxies)
   TAG     REVISION   NAMESPACES
   ...
   NAME                     WEBHOOKS   AGE   REV       TAG
   istio-sidecar-injector   2          40d   default
   ...
   ```
   Your numbers will differ. `istioctl tag list` may print an empty list or a `default` tag, depending on how the chart set things up; either is fine, but note which. The REV column tells you the current istiod's revision name: an install without a revision is called `default`.

2. **Choose names and get the new istioctl.** The istioctl that does the precheck should be the *target* version:
   ```bash
   export NEW=1.32.1                  # your target; use the current version if there's no newer patch
   export REVISION=${NEW//./-}        # 1-32-1: dots replaced by dashes
   echo $NEW $REVISION
   cd ~ && curl -L https://istio.io/downloadIstio | ISTIO_VERSION=$NEW sh -
   ~/istio-$NEW/bin/istioctl version --remote=false
   ~/istio-$NEW/bin/istioctl x precheck
   cd ~/k8s-lab
   ```
   You should see `1.32.1` as the client version, and the precheck end with something like `✔ No issues found when checking the cluster. Istio is safe to install or upgrade!`. If it lists issues, read each one and fix it (or write down why it doesn't apply) before going on. Write `NEW` and `REVISION` into `notes/istio-upgrade.md`. If you open a new terminal later, set both variables again.

3. **Read the upgrade page now** (see the note at the top), and compare its commands with steps 4 and Day 4. If they differ, follow the page for your version and note the difference in `notes/istio-upgrade.md`.

4. **Upgrade the CRDs, then install the new control plane beside the old one.** Use the same values file as the original install, plus the revision:
   ```bash
   helm repo update istio
   cd ~/k8s-lab/clusters/lab-kubeadm/istio
   helm upgrade istio-base istio/base -n istio-system --version $NEW --wait
   helm install istiod-$REVISION istio/istiod -n istio-system --version $NEW \
     -f istiod-values.yaml --set revision=$REVISION --wait
   kubectl -n istio-system get deploy -l app=istiod -L istio.io/rev
   cd ~/k8s-lab
   ```
   You should see two control planes:
   ```text
   NAME            READY   UP-TO-DATE   AVAILABLE   AGE   REV
   istiod          1/1     1            1           40d   default
   istiod-1-32-1   1/1     1            1           45s   1-32-1
   ```
   CRDs come first because the new istiod may understand new fields; CRDs are backward compatible, so the old istiod is happy with them. If `helm install` fails on the webhook or times out, `kubectl -n istio-system describe deploy istiod-$REVISION` and the pod's events say why (often an image still pulling).

5. **Check that nothing moved.** Installing a revision changes nothing for running proxies:
   ```bash
   istioctl proxy-status
   drills/istio/matrix.sh
   ```
   You should see every proxy (the waypoint, `bookinfo-gateway-istio`, and the ztunnel pods) still connected to the **old** istiod in the ISTIOD column (a pod name starting `istiod-` followed by a hash, *not* `istiod-1-32-1-`), with `SYNCED` states, and the matrix unchanged. The new istiod is running but idle.

6. **Break it: reuse the revision name.** Imagine you've changed a setting in `istiod-values.yaml` and try to install the same revision name again:
   ```bash
   helm install istiod-$REVISION istio/istiod -n istio-system --version $NEW \
     -f clusters/lab-kubeadm/istio/istiod-values.yaml --set revision=$REVISION
   ```
   You should see:
   ```text
   Error: INSTALLATION FAILED: cannot re-use a name that is still in use
   ```
   Helm protects you here. The real danger is the command that *would* work: `helm upgrade istiod-$REVISION ... --set something=else` changes a revision in place. Once proxies use it, that's an untested change to live traffic, which is exactly what revisions exist to prevent. Write in `notes/mistakes.md`: "never change a revision that's in use; new settings mean a new revision name". Don't run the upgrade.

7. **Commit the procedure so far:**
   ```bash
   git add notes && git commit -m "notes: istio canary upgrade, part 1"
   ```

### Check yourself
:::details What's the difference between a revision and a tag?
A revision is a complete istiod installation with its own name, and it doesn't change once used. A tag is a movable name that points at one revision; waypoints, gateways and namespaces refer to the tag, so moving the tag moves them all.
:::

:::details Which ambient components can't be canaried, and what does that mean for your maintenance window?
The Istio CNI node agent and ztunnel are upgraded in place. Restarting ztunnel on a node can briefly interrupt ambient connections there, so plan that step for a quiet time and watch traffic while you do it.
:::

:::details Why must the control plane be upgraded before ztunnel and CNI?
A newer istiod can configure older proxies, but an older istiod may not know how to configure newer ones. Keeping the control plane at least as new as the data plane (within one minor version) keeps them compatible throughout.
:::

:::details After step 4, which istiod is your waypoint connected to, and why?
The old one. Installing a revision moves nothing; the waypoint follows the `default` tag, which still points at the old revision until you move it on Day 4.
:::

Docs: ambupg canary

## Day 4: Move the data plane and remove the old revision
Goal: Upgrade CNI and ztunnel, move waypoints and gateways to the new revision by moving the tag, roll back once, and remove the old control plane.

:::note
**Outside reading needed today: none** beyond yesterday's "Upgrade with Helm" page. Keep it open: if its commands for your version differ from steps 2 to 5 below, follow the page and note the difference.
:::

### Learn (20 min)

#### Where you are
Yesterday you built the second kitchen: `istiod-1-32-1` runs beside the old `istiod`, and nothing uses it yet. Today you move everything across in the order the docs give, watching live traffic the whole time:

```text
1. CNI node agent     in place      (affects new pods only; running traffic shouldn't notice)
2. ztunnel            in place      (each node's ztunnel restarts: possible short blip)
3. move the tag       canary        (waypoint and gateway restart onto the new istiod)
   └─ roll back once, then forward again, to prove you can
4. delete old istiod  only when sure you won't roll back
```

#### Why watch traffic the whole time
"It seemed fine" isn't evidence. A loop that calls the product page twice a second and writes a timestamp next to each status code gives you a record: if step 2 caused 3 seconds of `000`, you'll see six bad lines with times, and you can write "ztunnel upgrade: about 3 s of resets on worker1" in your notes. That's the number your future maintenance window is planned on.

#### Moving the tag, and what it does
The tag `default` is a `MutatingWebhookConfiguration` named `istio-revision-tag-default`, labelled with the revision it points at. The Helm chart can render just that object for any revision:

```bash Moving the default tag, annotated (comments above each part, so it still runs if copied)
# render only the tag webhook template from the istiod chart,
# create the tag "default", point it at revision $REVISION,
# and replace the live object with the result
helm template istiod istio/istiod -s templates/revision-tags-mwc.yaml --version $NEW \
  --set revisionTags="{default}" --set revision=$REVISION \
  -n istio-system | kubectl apply -f -
```

When the tag moves, the new istiod sees that it now owns the `default` tag, so it takes over every Gateway without an `istio.io/rev` label: the `waypoint` and `bookinfo-gateway`. It rewrites their Deployments to use its own proxy version and address, and their pods roll over to the new revision. ztunnel isn't affected by the tag; it was pointed at the new revision directly in step 2 (`--set revision=`).

The template file name (`revision-tags-mwc.yaml`) has changed between Istio releases before. If `helm template` says it can't find it, check the name on the upgrade page.

#### The trap: who owns the tag?
Your first install had no revision name. Depending on the chart version, the `istiod` Helm release may have created the `default` tag webhook itself, which makes it *Helm's* object, owned by release `istiod`. When you `helm delete istiod`, Helm deletes everything it owns, including that webhook, even though you've since pointed it at the new revision. So you check ownership before deleting, and re-create the tag if it vanishes.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Data plane | The proxies that carry traffic: ztunnel, waypoints, gateways |
| `istio-revision-tag-default` | The webhook object that *is* the `default` tag |
| Release ownership | Helm deletes every object a release created when the release is deleted |
| Maintenance window | The time you plan for a change that may disrupt traffic |

### Do
1. **Start the traffic recorder** in a second terminal, and leave it running until step 5:
   ```bash
   GW=$(kubectl get gateway bookinfo-gateway -o jsonpath='{.status.addresses[0].value}')
   while true; do printf '%s %s\n' "$(date +%T)" "$(curl -s -o /dev/null -w '%{http_code}' -m 2 http://$GW/productpage)"; sleep 0.5; done | tee ~/upgrade.log
   ```
   You should see a steady stream like `10:02:11 200`. Back in the first terminal, set `NEW` and `REVISION` again if it's a new shell (`export NEW=1.32.1 REVISION=1-32-1`, your values from `notes/istio-upgrade.md`).

2. **Upgrade CNI, then ztunnel, in place.** Note the time before each:
   ```bash
   cd ~/k8s-lab/clusters/lab-kubeadm/istio
   date +%T; helm upgrade istio-cni istio/cni -n istio-system --version $NEW -f cni-values.yaml --wait
   date +%T; helm upgrade ztunnel istio/ztunnel -n istio-system --version $NEW -f ztunnel-values.yaml \
     --set revision=$REVISION --wait
   kubectl -n istio-system rollout status ds/ztunnel
   kubectl -n istio-system get ds -o wide
   istioctl proxy-status | grep -E 'NAME|ztunnel'
   cd ~/k8s-lab
   ```
   You should see both DaemonSets with the new image tag in the IMAGES column (for example `.../ztunnel:1.32.1`; if you're reinstalling the same version the tag won't change, but the pods' AGE will be new), and every ztunnel connected to an `istiod-1-32-1-…` pod. Look at the recorder: during the ztunnel step you may see a few `000` lines, one burst per node as its ztunnel restarted. Count them:
   ```bash
   grep -v ' 200$' ~/upgrade.log
   ```
   Write the times and counts in `notes/istio-upgrade.md`. If ztunnel pods stay not ready, `kubectl -n istio-system logs ds/ztunnel --tail 30` usually shows them failing to reach the new istiod: check `istiod-$REVISION` is Running.

3. **Move the `default` tag to the new revision.** Look at what you'll apply first, then apply it:
   ```bash
   helm template istiod istio/istiod -s templates/revision-tags-mwc.yaml --version $NEW \
     --set revisionTags="{default}" --set revision=$REVISION -n istio-system > /tmp/tag-default.yaml
   grep -E '^  name:|istio.io/(rev|tag):|name: istiod' /tmp/tag-default.yaml | sort -u
   kubectl apply -f /tmp/tag-default.yaml
   istioctl tag list
   kubectl get pods -A -l gateway.networking.k8s.io/gateway-name -w
   ```
   The `grep` should show the name `istio-revision-tag-default`, `istio.io/tag: default`, `istio.io/rev: 1-32-1` and a Service `istiod-1-32-1`: that's the sign pointing at the new kitchen. After applying, `istioctl tag list` shows `default` → `1-32-1`, and the watch shows the waypoint and gateway pods being replaced (new names, `Running`, `1/1`). Press Ctrl+C to stop watching. Then:
   ```bash
   istioctl proxy-status
   ```
   You should see the waypoint and `bookinfo-gateway-istio` now on an `istiod-1-32-1-…` pod. If they're still on the old istiod after two minutes (this can happen when the version didn't change, so the Deployment didn't need rewriting), restart them yourself and check again:

   ```bash
   kubectl rollout restart deploy/waypoint deploy/bookinfo-gateway-istio
   ```

   Check the recorder for gaps: a gateway pod swap is usually seamless or a single bad line.

4. **Roll back once, then forward again.** Point the tag back at the old revision. The old istiod was installed without a revision, so its revision value is the empty string; render it and **check** before applying:
   ```bash
   helm template istiod istio/istiod -s templates/revision-tags-mwc.yaml --version $NEW \
     --set revisionTags="{default}" --set revision="" -n istio-system > /tmp/tag-rollback.yaml
   grep -E 'istio.io/rev:|name: istiod' /tmp/tag-rollback.yaml | sort -u
   ```
   You want `istio.io/rev: default` and the Service `istiod` (no suffix). If it says `istiod-default`, or anything other than a Service that exists (`kubectl -n istio-system get svc | grep istiod`), don't apply it: the webhook would point at nothing. Use this instead, and note that in your notes:

   ```bash
   istioctl tag set default --revision default --overwrite
   ```

   When the render looks right:
   ```bash
   kubectl apply -f /tmp/tag-rollback.yaml
   istioctl tag list
   sleep 60; istioctl proxy-status | grep -E 'NAME|waypoint|gateway'
   ```
   You should see the tag back on `default` and the waypoint and gateway back on the old istiod (restart them as in step 3 if they don't move). That's your rollback, rehearsed: one apply. Now go forward again and check the new revision shows:

   ```bash
   kubectl apply -f /tmp/tag-default.yaml
   istioctl proxy-status
   ```

5. **Check who owns each webhook, then delete the old control plane.**
   ```bash
   kubectl get mutatingwebhookconfigurations -o custom-columns=NAME:.metadata.name,RELEASE:.metadata.annotations.meta\\.helm\\.sh/release-name,REV:.metadata.labels.istio\\.io/rev,TAG:.metadata.labels.istio\\.io/tag
   ```
   You should see something like:
   ```text
   NAME                            RELEASE         REV      TAG
   istio-revision-tag-default      istiod          1-32-1   default
   istio-sidecar-injector          istiod          default  <none>
   istio-sidecar-injector-1-32-1   istiod-1-32-1   1-32-1   <none>
   ```
   Read the first line: if RELEASE says `istiod`, the old release owns the tag, and deleting it will delete the tag too. Delete, then check:
   ```bash
   helm delete istiod -n istio-system
   istioctl tag list
   kubectl apply -f /tmp/tag-default.yaml     # only if the default tag disappeared
   istioctl tag list
   ```
   You should end with `default` → `1-32-1` in the tag list, and `kubectl -n istio-system get deploy -l app=istiod` showing only `istiod-1-32-1`. Stop the recorder now (Ctrl+C in the second terminal) and count the bad lines once more: `grep -vc ' 200$' ~/upgrade.log`.

6. **Verify end to end:**
   ```bash
   istioctl version
   istioctl analyze -A
   drills/istio/matrix.sh
   istioctl proxy-status
   ```
   You should see a single control plane version, `✔ No validation issues found` (or only warnings you already knew about), your usual matrix, and every proxy on `istiod-1-32-1-…`. Open Kiali (as in week 20) and check the graph is green after a few minutes of traffic. If Kiali shows a warning that it can't find `istiod`, that's because the old `istiod` Service is gone; it may need its configuration pointed at the new revision (note it, and check Kiali's docs if it bothers you; the mesh itself is fine).

7. **Make a rebuild match what's running.** Update `clusters/lab-kubeadm/istio/install.sh` so a rebuild installs the revision, not a revision-less istiod:
   ```bash clusters/lab-kubeadm/istio/install.sh (the changed lines)
   REVISION=${V//./-}
   helm upgrade --install istiod-$REVISION istio/istiod -n istio-system --version $V -f istiod-values.yaml \
     --set revision=$REVISION --wait
   helm upgrade --install ztunnel istio/ztunnel -n istio-system --version $V -f ztunnel-values.yaml \
     --set revision=$REVISION --wait
   helm template istiod istio/istiod -s templates/revision-tags-mwc.yaml --version $V \
     --set revisionTags="{default}" --set revision=$REVISION -n istio-system | kubectl apply -f -
   ```
   Set `V` at the top of the script to your new version, and change the release line in `uninstall.sh` to the block below (the second line is needed because no release owns the tag webhook now):

   ```bash
   helm uninstall istiod-$REVISION -n istio-system
   kubectl delete mutatingwebhookconfiguration istio-revision-tag-default
   ```

8. **Finish the notes and commit.** `notes/istio-upgrade.md` should now list every command in order, with the disruption you measured at each step (for example "CNI: none. ztunnel: 4 bad lines, about 2 s, during worker1's restart. Tag move: none. Delete old istiod: none."). Then:
   ```bash
   git add clusters notes && git commit -m "feat: istio upgraded with canary revision"
   ```

**Break/fix.** Step 4 above: move the tag to the new revision, then back, while the recorder runs. Before you do it, predict which pods restart and whether the recorder will show errors.

:::details Break/fix answer (try it first)
Only the waypoint and the ingress gateway pods follow the tag, so only they restart (ztunnel was moved directly in step 2 and doesn't care about the tag). A gateway pod swap is a normal rolling update, so the recorder usually shows no errors, or a single bad line. Moving the tag back returns them to the old istiod. The real danger in this area isn't the move: it's deleting the old release before checking webhook ownership, which can delete the `default` tag with it and leave the waypoint and gateway with no revision managing them.
:::

### Check yourself
:::details Which step caused a disruption in your traffic loop, and how long was it?
Your own numbers from `~/upgrade.log`. Usually the ztunnel upgrade is the only step with visible errors, a second or a few per node.
:::

:::details How do you roll back the waypoints after moving the tag?
Point the `default` tag back at the old revision (render the tag webhook with the old revision and apply it, or `istioctl tag set default --revision <old> --overwrite`), then check `istioctl proxy-status`. It only works while the old istiod still exists.
:::

:::details Why did you check webhook ownership before `helm delete istiod`?
If the old `istiod` release created the `istio-revision-tag-default` webhook, Helm deletes it with the release, removing the `default` tag even though it now points at the new revision.
:::

:::details Why does ztunnel get `--set revision=` while waypoints are moved by the tag?
ztunnel is a DaemonSet installed by its own Helm chart, so you tell it directly which istiod to use. Waypoints and gateways are created by istiod from Gateway objects, and the tag decides which istiod manages them.
:::

Docs: ambupg canary helm

## Day 5: Gate rehearsal
Goal: Rehearse every part of the gate on a fresh namespace from git, and fix whatever doesn't rebuild cleanly.

:::note
**Outside reading needed today: none.** Everything is built from your own repo and the weeks 16 to 21 pages.
:::

### Learn (20 min)

#### The gate, in four parts
The phase 5 gate asks for four things, **all from manifests in git**:

| Part | What proves it | Where it lives in your repo |
|---|---|---|
| Multi-service app in the mesh with mTLS | Every pod `HBONE`, STRICT mTLS, `outside` gets `000` | `apps/bookinfo/base/`, `clusters/lab-kubeadm/istio/peerauthentication-strict.yaml` |
| Authorisation policy | The matrix: allowed calls 200, denied ones 403 or 000 | `apps/bookinfo/policies/` |
| Weighted canary | Measured split at each step, one commit per step | `apps/bookinfo/routing/` plus today's overlay |
| Broken config found and fixed with `istioctl` | A break/fix round, with the commands you used | `drills/istio/breakfix.sh` |

#### Why rehearse in a new namespace?
Everything so far was built up in `default`, a bit at a time, over six weeks. Some of it may only work *because something was left lying around*: a label you added by hand, an object you applied once and never committed, a name that's spelled `default` inside a file. A dress rehearsal on an empty stage finds those. If `gate` comes up working from git alone, your repo is really the source of truth. If it doesn't, you've found exactly what to fix, today, instead of during the gate.

Analogy: a recipe you've cooked many times in your own kitchen. Cooking it in a friend's kitchen reveals that step 3 secretly relies on "the pan that's always on the stove".

#### The one thing Kustomize won't fix for you
A Kustomize overlay with `namespace: gate` rewrites every object's `metadata.namespace`. It does **not** look inside your policies, where identities are written as text:

```yaml A week 17 policy rule, and the problem
      - from:
          - source:
              principals:
                - cluster.local/ns/default/sa/bookinfo-gateway-istio   # still says default!
```

In `gate`, the gateway's identity is `cluster.local/ns/gate/sa/bookinfo-gateway-istio`. A policy that still names `ns/default` allows nobody in `gate`, and the matrix fills with `000`s. Kustomize has a `replacements` feature that can rewrite fields like this, but it's fiddly for strings inside lists. The simple, honest fix: a tiny script in git that builds the overlay and swaps `/ns/default/` for `/ns/gate/` on the way to `kubectl apply`. It's still "from git": the overlay and the script are both committed.

```text
kubectl kustomize overlays/gate  ──►  sed /ns/default/ → /ns/gate/  ──►  kubectl apply -f -
```

#### The overlay
```text apps/bookinfo/overlays/gate/
kustomization.yaml     namespace: gate; uses ../../base, ../../policies, ../../routing
reviews-weights.yaml   a patch that sets the canary weights for gate only
```

The patch is the canary's control knob: tomorrow's gate canary is three commits that each change only this file, and `default` is never touched.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Dress rehearsal | Doing the whole thing once, for real, before it counts |
| Overlay | A Kustomize folder holding only the differences for one situation |
| Patch | A partial object Kustomize merges onto a base object |
| Namespace-agnostic | Manifests that work in any namespace, with nothing hard-coded |

### Do
1. **Check the base has everything a fresh namespace needs.**
   ```bash
   cd ~/k8s-lab
   ls apps/bookinfo/base
   kubectl kustomize apps/bookinfo/base | grep '^kind:' | sort | uniq -c
   ```
   You should see roughly: `Namespace` (from `namespace.yaml`, with the ambient and waypoint labels), the Bookinfo Deployments, Services and ServiceAccounts, two `Gateway`s (`bookinfo-gateway` and `waypoint`), the ingress HTTPRoutes and the `Certificate`. If there's no `curl` Deployment, the test client was never in git: copy it in so every namespace gets one:
   ```bash
   cp ~/istio-1.32.*/samples/curl/curl.yaml apps/bookinfo/base/
   sed -i '/^resources:/a\  - curl.yaml' apps/bookinfo/base/kustomization.yaml
   ```

2. **Write the overlay.**
   ```yaml apps/bookinfo/overlays/gate/kustomization.yaml
   apiVersion: kustomize.config.k8s.io/v1beta1
   kind: Kustomization
   namespace: gate                # every object goes into gate
   resources:
     - ../../base
     - ../../policies
     - ../../routing
   patches:
     - path: reviews-weights.yaml # gate's own canary weights
   ```
   ```yaml apps/bookinfo/overlays/gate/reviews-weights.yaml
   apiVersion: gateway.networking.k8s.io/v1
   kind: HTTPRoute
   metadata:
     name: reviews
   spec:
     rules:                       # replaces the whole rules list from routing/
       - backendRefs:
           - name: reviews-v1
             port: 9080
             weight: 90
           - name: reviews-v3
             port: 9080
             weight: 10
         timeouts:
           request: 2s
   ```
   Check what it builds:
   ```bash
   kubectl kustomize apps/bookinfo/overlays/gate | grep -A4 '^kind: Namespace'
   kubectl kustomize apps/bookinfo/overlays/gate | grep -c 'ns/default/'
   ```
   You should see a Namespace named `gate` with the labels `istio.io/dataplane-mode: ambient` and `istio.io/use-waypoint: waypoint`, and a count above zero: those are the identities still saying `default`. (If the Namespace is still called `default`, your Kustomize version didn't rename it: add `namespace.yaml` for `gate` to the overlay and a `patches` entry with `$patch: delete` for the Namespace `default`, or simply remove `namespace.yaml` from base and give each overlay its own.)

3. **Write the apply script.**
   ```bash drills/istio/gate-apply.sh
   #!/bin/bash
   # Build the gate overlay, point identities at the gate namespace, apply.
   set -euo pipefail
   cd ~/k8s-lab
   kubectl kustomize apps/bookinfo/overlays/gate \
     | sed 's#cluster.local/ns/default/#cluster.local/ns/gate/#g' \
     | kubectl apply -f -
   ```
   ```bash
   chmod +x drills/istio/gate-apply.sh
   drills/istio/gate-apply.sh
   kubectl -n gate get pods
   ```
   You should see a long list of `created` lines, then (after a minute or two of image pulls) every pod `1/1 Running`, including `waypoint-…` and `bookinfo-gateway-istio-…`. If the apply fails with `namespaces "gate" not found`, run it again: the first run created the namespace a moment too late for some objects.

4. **Check every part is in the mesh.**
   ```bash
   istioctl ztunnel-config workloads | grep -E 'NAMESPACE|gate'
   istioctl waypoint list -n gate
   kubectl -n gate get gateway,httproute
   istioctl analyze -n gate
   ```
   You should see every `gate` pod with protocol `HBONE` and `waypoint` in the WAYPOINT column, the waypoint listed, both Gateways `PROGRAMMED True` (the ingress one with its own MetalLB address, such as `192.168.122.201`), and no analyze errors.

5. **Make the test scripts namespace-aware.** `matrix.sh` and `split.sh` have `default` baked in. Give both an `NS` variable that defaults to `default`, so they still work as before:
   ```bash
   sed -i -e '2i NS=${NS:-default}' \
          -e 's#kubectl exec#kubectl -n $NS exec#g' \
          -e 's#kubectl get svc#kubectl -n $NS get svc#' \
          -e 's#productpage\.default#productpage.$NS#g' drills/istio/matrix.sh
   sed -i 's#kubectl exec deploy/curl#kubectl -n ${NS:-default} exec deploy/curl#' drills/istio/split.sh
   grep -n 'NS' drills/istio/matrix.sh drills/istio/split.sh
   drills/istio/matrix.sh                 # default, unchanged
   NS=gate drills/istio/matrix.sh         # the new namespace
   ```
   Read the `grep` output to check every `kubectl exec` and the gateway lookup now mention `$NS` (the `outside` line keeps its own `-n outside` and should now call `productpage.$NS`). You should see the same results for `gate` as for `default`. A column of `000`s for `gate` means the identities weren't rewritten: check `kubectl -n gate get authorizationpolicy -o yaml | grep 'ns/'`.

6. **Prove the canary through the gateway.** The week 17 policies don't let `curl` call `reviews` directly, so measure what real users see, with Day 1's `split-gw.sh`. It already takes `NS` and looks up the gateway address in that namespace:
   ```bash
   NS=gate drills/istio/split-gw.sh 100
   ```
   You should see roughly `90 v1 (no stars) or error` and `10 v3 (red stars)`. If you get 100 "v1 or error" here but the script works for `default`, check the `gate` gateway Service has an address: `kubectl -n gate get svc bookinfo-gateway-istio`.

7. **Break `gate` and fix it with `istioctl`.** The break/fix script already takes a namespace (`NS=${2:-default}`). But its `reset` re-applies the policies and the canary route with `kubectl apply -k apps/bookinfo/policies/` and `kubectl apply -k apps/bookinfo/routing/`, which put *default*-namespace objects into `default`, not `gate`. Fix those two reset lines first (`gate-apply.sh` re-applies both, with gate's own canary weights):
   ```bash drills/istio/breakfix.sh (replace the policies and routing lines in reset)
       if [ "$NS" = default ]; then
         kubectl apply -k ~/k8s-lab/apps/bookinfo/policies/ >/dev/null
         kubectl apply -k ~/k8s-lab/apps/bookinfo/routing/ >/dev/null
       else ~/k8s-lab/drills/istio/gate-apply.sh >/dev/null; fi
   ```
   Keep this block after the line that deletes `reviews-pin-v2`, so the pin is gone before the canary comes back. Then run one round, using only `istioctl` (and reading logs) to find the cause:
   ```bash
   drills/istio/breakfix.sh random gate
   NS=gate drills/istio/matrix.sh
   NS=gate drills/istio/split-gw.sh 30
   istioctl analyze -n gate
   istioctl ztunnel-config workloads | grep gate
   istioctl waypoint list -n gate
   istioctl ztunnel-config policies | grep gate
   ```
   Write down, in `notes/week-21.md`, every command you used and which one pointed at the cause. Fix it, confirm with the matrix (and with `split-gw.sh`, if the task was about routing), then `drills/istio/breakfix.sh reset gate`.

8. **Delete and do it all again, without notes.**
   ```bash
   kubectl delete namespace gate
   kubectl get ns gate                    # wait until NotFound
   ```
   Then repeat steps 3, 4, 5 (just the `NS=gate` run), 6 and 7 from memory, timing yourself. Anything you had to do by hand that isn't in git (a label, a `kubectl edit`, an extra apply) goes into the repo now, and into `notes/mistakes.md`.

9. **Commit:**
   ```bash
   git add apps drills notes && git commit -m "feat: bookinfo overlays for gate rehearsal"
   ```

**Break/fix.** Step 7 above: break the `gate` namespace and fix it with `istioctl` only.

:::details Break/fix answer (try it first)
Follow the runbook order. Read the symptom first: the matrix, and `split-gw.sh` if the script printed a routing task (stars of every colour when the task says all black points at `wronghost`). Then `istioctl analyze -n gate` and the routes' status (`kubectl -n gate get httproute`, then `status.parents` of any route you don't recognise: catches `wronghost` and maybe `routeclash`). Then `istioctl ztunnel-config workloads` (catches `unlabelled`: a `TCP` pod) and `istioctl waypoint list`. Then `istioctl ztunnel-config policies` and the ztunnel and waypoint logs (catch `conflict`, `waypointsa` and `wrongsa` by the denied identity). Fix the manifest in git and re-run `gate-apply.sh`; if you needed `kubectl edit`, commit the same change to git. The exception is `wronghost`: its pin route is a drill object that isn't in git, so you fix it in the cluster, and `reset` removes it and restores the canary from git.
:::

### Check yourself
:::details Did anything need a manual step that isn't in git? What did you change?
Your own answer. Common ones: the `curl` client not in base, identities hard-coded to `ns/default`, a namespace label added by hand in week 16, a `reset` that only knew about `default`.
:::

:::details Why does `namespace: gate` in the overlay not fix the identities in the policies?
Kustomize sets `metadata.namespace` on every object, but principals like `cluster.local/ns/default/sa/...` are plain strings inside the policy rules, which it doesn't touch.
:::

:::details Why measure the gate canary through the gateway instead of with `split.sh`?
The week 17 policies only let `productpage` call `reviews`, so `curl` calling `reviews` directly is denied. Through the gateway, `productpage` calls `reviews` as normal, and the star colour shows which version answered.
:::

:::details How long did the full rehearsal take, and which part are you least confident about?
Your own answer, in `notes/week-21.md`. Practise that part again tomorrow before you start the gate.
:::

Docs: kust analyze shift

## Day 6 (weekend): Phase 5 gate and tag
Goal: Pass the secure mesh gate from git, tag it, and decide about the ICA. Allow about 3 hours.

:::note
**Outside reading needed today: none for the gate.** Only if you're considering the optional Istio Certified Associate exam ("Decide about the ICA", at the end of Do): read the official **ICA exam page** (the `ica` link at the bottom of this day) for the current price, Istio version and exam domains, because those change and this page can't keep up with them.
:::

### Learn (15 min)

#### What "passing" means
The gate, word for word: "Deploy a multi-service app in the mesh with mTLS and an authorisation policy, canary a new version with weighted routing, and find and fix a broken mesh configuration using `istioctl`, all from manifests in git."

You pass when each of the tasks below meets its "done when" line, **without any change to the cluster that isn't in git**. If you have to `kubectl edit` something to make it work, that's fine during the attempt, but the same change must be committed before you tick the task. Yesterday's rehearsal was the practice; today you time it.

#### How today is laid out
Four timed tasks, like an exam. Each says what to do and how you'll know it's done. Try each task on your own first, with the clock running; the worked answer is hidden underneath. Open it only after you've finished or run out of time, and write down what you missed.

| Task | Gate part | Time box |
|---|---|---|
| 1 | App in the mesh, mTLS, authorisation, from git | 40 min |
| 2 | Weighted canary from commits | 40 min |
| 3 | Find and fix a broken config with `istioctl` | 30 min |
| 4 | Record, merge, tag | 20 min |

#### The tools you'll lean on, in one place
| Need | Tool |
|---|---|
| Build and apply `gate` from git | `drills/istio/gate-apply.sh` |
| Prove allows and denials | `NS=gate drills/istio/matrix.sh` |
| Prove the canary split | `NS=gate drills/istio/split-gw.sh 100` |
| Is every pod in the mesh? | `istioctl ztunnel-config workloads` |
| Is the config valid? | `istioctl analyze -n gate` |
| Who was denied, and by what? | `istioctl ztunnel-config policies`, ztunnel log, waypoint access log |

#### The ICA, briefly
The Istio Certified Associate is an optional, hands-on Linux Foundation exam: tasks done in a live terminal, against the clock. Current guides put it at about 2 hours, 15 to 20 tasks and a 68% pass mark, with traffic management and security carrying most of the weight. That's very close to what you've done for six weeks. The price, the Istio version it's based on, and the exact domains change, so check the exam page before deciding.

### Do
#### Task 1: the app, in the mesh, secured, from git (40 min)

Start from nothing:
```bash
cd ~/k8s-lab && git switch phase-05/week-21-breakfix-upgrade && git status
kubectl delete namespace gate --ignore-not-found --wait
```
Then deploy Bookinfo into `gate` with mTLS and the policies, from the repo only, and prove it.

**Done when:** every `gate` pod is `HBONE` with the waypoint; STRICT mTLS is on (the `outside` client gets `000`); and the matrix for `gate` matches the matrix for `default`.

:::details Task 1 worked answer
```bash
kubectl get peerauthentication -n istio-system        # STRICT, from week 17; if missing:
# kubectl apply -f clusters/lab-kubeadm/istio/peerauthentication-strict.yaml
drills/istio/gate-apply.sh
kubectl -n gate wait --for=condition=Ready pod --all --timeout=300s
istioctl ztunnel-config workloads | grep -E 'NAMESPACE|gate'
istioctl waypoint list -n gate
NS=gate drills/istio/matrix.sh
diff <(drills/istio/matrix.sh) <(NS=gate drills/istio/matrix.sh) && echo "same as default"
```
What each proves: the `PeerAuthentication` is the mesh-wide mTLS requirement; `ztunnel-config workloads` showing `HBONE` proves each pod is in the mesh (so its traffic is mTLS); the `outside -> productpage` line at `000` proves plain-text clients are refused; the other matrix lines prove the authorisation policies allow and deny exactly as designed. (`matrix-baseline.txt` from week 17 was saved before any policy existed, so compare with the live `default` matrix instead.) If `gate-apply.sh` needs a second run because the namespace was created a moment late, that's fine; if anything else needed a manual step, fix it in git now.
:::

#### Task 2: a weighted canary, from commits (40 min)

In `gate`, take `reviews` from 10% v3 (already committed on Day 5) to 50% to 100%, one commit per step, measuring after each.

**Done when:** `git log --oneline apps/bookinfo/overlays/gate` shows a commit for each of the 50% and 100% steps (on top of Day 5's 10% one), and each measured split is within normal wobble of its weights.

:::details Task 2 worked answer
The knob is `apps/bookinfo/overlays/gate/reviews-weights.yaml` from Day 5. The 10% step is already applied from Task 1, so just measure it with the last line below. For the 50% and 100% steps, edit the two `weight:` values, then:
```bash
git add apps/bookinfo/overlays/gate && git commit -m "feat(gate canary): reviews-v3 at 50%"
drills/istio/gate-apply.sh
kubectl -n gate get httproute reviews -o jsonpath='{range .status.parents[*].conditions[*]}{.type}={.status}{"\n"}{end}'
NS=gate drills/istio/split-gw.sh 100
```
Weights 50/50, then 0/100 (change the message to 100% the second time). Expect roughly 10, 50 and 100 `v3 (red stars)` out of 100. Rollback, if a step looks wrong, is to revert the last commit and apply again. (`kubectl apply` never deletes anything, but nothing needs deleting here: each step only changes weights on the same route.)

```bash
git revert --no-edit HEAD
drills/istio/gate-apply.sh
```

:::

#### Task 3: find and fix a broken mesh (30 min)

Let the script break `gate` without telling you how:
```bash
drills/istio/breakfix.sh random gate
```
Find the cause using `istioctl` (plus logs), fix it, and if the fault is in a manifest, fix it **in git**.

**Done when:** `NS=gate drills/istio/matrix.sh` matches Task 1 again, any task the script printed is met (for a routing task, `NS=gate drills/istio/split-gw.sh` shows it), `istioctl analyze -n gate` is clean, and `notes/week-21.md` lists the commands you ran and the one that found the cause.

:::details Task 3 worked answer
Work the runbook in order and stop at the first layer that looks wrong:
```bash
NS=gate drills/istio/matrix.sh                       # 1. symptom: which lines changed? 403, 000, 500?
NS=gate drills/istio/split-gw.sh 30                  #    and the stars, if the task is about routing
istioctl ztunnel-config workloads | grep gate        # 2. any pod TCP instead of HBONE?
istioctl analyze -n gate                             # 3. invalid or conflicting config?
istioctl waypoint list -n gate; kubectl -n gate get virtualservice,httproute   # 4. routing objects
kubectl -n gate get httproute <name> -o jsonpath='{range .status.parents[*]}{.parentRef.name}: {range .conditions[*]}{.type}={.status} {end}{"\n"}{end}'   # was it accepted?
istioctl ztunnel-config policies | grep gate         # 5. what L4 policy did ztunnel receive?
kubectl -n istio-system logs ds/ztunnel --tail 50 | grep -i -E 'deny|rbac'      # 6. who was refused?
kubectl -n gate logs deploy/waypoint --tail 30 | grep -E ' 403 | 500 | 503 '
```
How each scenario shows up, and the fix:
- `conflict`: 403s to `reviews`; an extra DENY policy `reviews-hardening`. Delete it.
- `wronghost`: the task says every page should show black stars, but `split-gw.sh` shows all three colours. `kubectl -n gate get httproute` lists `reviews-pin-v2` and no `reviews`; its status shows parent `review` not accepted (or no status), and analyze may report it. Fix `parentRefs` to `reviews` (`kubectl -n gate edit httproute reviews-pin-v2`), then check the status shows `reviews: Accepted=True` and the stars are all black. Neither deleting the pin (the even spread stays) nor re-applying the canary (red stars) meets the task. The pin isn't in git, so this fix lives only in the cluster; `reset gate` removes it.
- `unlabelled`: `frontend` pod is `TCP`. `kubectl label ns frontend istio.io/dataplane-mode=ambient`.
- `waypointsa`: in-mesh callers get `503`, gateway still `200`; ztunnel log shows `.../sa/waypoint` refused. Re-run `gate-apply.sh` (the policy in git is right).
- `routeclash`: a VirtualService and an HTTPRoute both for `ratings`. Delete one.
- `wrongsa`: pages served by `reviews-v3` lose ratings (all of them once the canary is at 100%); ztunnel or waypoint log shows `.../sa/reviews-canary`. Set `reviews-v3` back to `bookinfo-reviews`.

Finish with `drills/istio/breakfix.sh reset gate` and the matrix.
:::

#### Task 4: record, merge and tag (20 min)

Tick the gate on the phase 5 page, write `notes/week-21.md` (your times and misses) and a phase summary in `notes/phase-05.md` (what you built, what you'd do differently, what you're least sure of). Then:
```bash
git add . && git commit -m "notes: phase 5 gate passed" && git push -u origin phase-05/week-21-breakfix-upgrade
gh pr create --fill --base main && gh pr merge --merge
git switch main && git pull
git tag -a phase-05-complete -m "Phase 5: secure mesh app gate passed" && git push origin phase-05-complete
git ls-remote --tags origin | grep phase-05
```
You should see the PR URL, the merge, and finally a line ending in `refs/tags/phase-05-complete`. If `git push origin phase-05-complete` says the tag already exists, you tagged before; check it points at the right commit:

```bash
git show phase-05-complete --stat
```

#### Tidy up

Keep `gate` if you like, or remove it to free memory:

```bash
kubectl delete namespace gate frontend --ignore-not-found
```

Leave lab-kubeadm with Istio installed: phase 6 runs on lab-k3s, and week 22 shuts these VMs down to free memory. You come back to lab-kubeadm for live migration in week 26 and GitOps in week 28.

#### Decide about the ICA

Read the exam page (see the note at the top), check the Istio version and the domains, and write your decision and a date, or "not now", in `notes/phase-05.md`. If you're sitting it, plan two evenings a week of timed tasks from weeks 16 to 21 alongside phase 6: your `breakfix.sh` and the Task 1 to 3 format above are good practice material. Commit the note on `main` and push.

### Check yourself
:::details Could someone else pass this gate from your repo and notes alone?
They should be able to: run `gate-apply.sh`, the matrix and split scripts, and the break/fix script, with `notes/istio-upgrade.md` and `notes/phase-05.md` explaining the rest. If any step lives only in your head, write it down.
:::

:::details Which mesh skill would you most like to practise again before using Istio for real?
Your own answer, in `notes/phase-05.md`. The slowest task today is a good hint.
:::

:::details Is `phase-05-complete` on origin, and how do you check?
This lists it if the push worked:

```bash
git ls-remote --tags origin | grep phase-05
```
:::

:::details In Task 3, why fix the cause in git rather than only in the cluster?
Because the gate is "from manifests in git". A fix that only exists in the cluster disappears at the next rebuild or GitOps sync, and the same fault comes back.
:::

Docs: ica ambupg analyze

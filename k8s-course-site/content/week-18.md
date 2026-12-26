---
week: 18
phase: 5
title: Traffic management
short: Traffic management
cluster: lab-kubeadm
branch: phase-05/week-18-traffic
summary: Weighted routing for a canary, header-based routing, retries and timeouts, circuit breaking and fault injection. Do each with Istio's own resources and with Gateway API `HTTPRoute`s, and note where they differ.
lede: You route Bookinfo's traffic precisely: a canary that moves from 10% to 100%, routing by header, timeouts and retries, injected delays and errors, and a circuit breaker under load. Each lab uses both Istio's APIs and the Gateway API, and you keep a table of where they differ.
links: itm shift fault cb
---
Week 16 built the mesh and week 17 decided who may talk to whom. This week decides **where requests go and how failures are handled**: send 10% of traffic to a new version, send one tester to a preview, give up on slow calls, retry failed ones, stop hammering a struggling service, and deliberately inject failures to see how the app copes.

All of this is L7 work (it needs to read the HTTP request), so in ambient mode it happens in the **waypoint** you created in week 16. Every lab assumes `default` is enrolled in ambient and uses `waypoint`.

### Two APIs for the same job
You'll do most labs twice, because Istio has two ways to say "route this traffic":
- **Gateway API** (`gateway.networking.k8s.io/v1`): `HTTPRoute`, the Kubernetes-wide standard you met in week 5. Istio recommends it for new work, and it's the API ambient was designed around.
- **Istio's own API** (`networking.istio.io/v1`): `VirtualService` (routing rules) and `DestinationRule` (settings for the destination). Older, Istio-only, and still the only way to do a few things, such as fault injection.

You'll keep a two-column table of the differences in `notes/routing-apis.md` as you go.

:::note
**Version note.** This week uses Istio 1.32 with the Gateway API standard channel installed in week 16. Ambient's support for `VirtualService` has historically lagged behind its Gateway API support, and some Gateway API fields (retries in particular) have lived in the experimental channel. Where that matters, the day tells you how to check your own cluster rather than trusting this page.
:::

### Rules for the week
- Never attach both a VirtualService and an HTTPRoute to the **same** Service at once: the result is hard to predict. Delete one before you apply the other, and run `istioctl analyze` after every change.
- Week 17's authorisation policies are switched off this week (Day 1 step 1), because they would block the test clients. They're safe in git. **Don't apply `apps/bookinfo/overlays/lab-kubeadm` this week**, since it would bring them back; apply only `apps/bookinfo/routing`. Week 21 puts them back for the gate.
- Record each difference you find in `notes/routing-apis.md`, as a two-column table.

### This week's git habit
- Work on the branch `phase-05/week-18-traffic`, created on Day 1.
- Routing manifests live in `apps/bookinfo/routing/`, test scripts in `drills/istio/`.
- Commit each canary step separately, so `git log` tells the story of the rollout.
- Day 6 ends with a push, a pull request and a merge.

## Day 1: A canary with HTTPRoute weights
Goal: Move traffic from `reviews-v1` to `reviews-v3` in steps with HTTPRoute weights, measuring the split at each step.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (25 min)

#### The problem: every release is a gamble
With a plain Deployment rolling update (week 1), a new version replaces the old one for *everybody* within a minute. If v3 has a bug that only shows under real traffic, every user hits it. A **canary release** is the cautious alternative: send a small share of real traffic to the new version, watch it, and increase the share only while it behaves. If it misbehaves, turn the share back to zero, and only a few users ever saw it.

The name comes from miners taking a canary underground: if the air went bad, the canary suffered first, and the miners got out. Your 10% of users are the canary. (Where the analogy breaks: you can turn your canary's share back to zero in seconds.)

#### Why the mesh does it better than replicas
You *could* fake a canary without a mesh: 9 pods of v1 and 1 pod of v3 behind one Service gives roughly 10%. But then the split depends on pod counts: to get 1% you'd need 99 v1 pods. In the mesh, the waypoint decides per request, so the split is whatever you write, whatever the pod counts.

#### The route, annotated
On week 16 Day 5 you wrote an HTTPRoute whose parent is a **Service**: a GAMMA route, "rules for traffic going to this Service inside the mesh". A canary is the same thing with **weights**:

```yaml apps/bookinfo/routing/reviews-canary.yaml, annotated
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: reviews
  namespace: default
spec:
  parentRefs:
    - group: ""
      kind: Service         # traffic TO the reviews Service (mesh traffic)...
      name: reviews
      port: 9080
  rules:
    - backendRefs:          # ...is shared out between these Services
        - name: reviews-v1  # one Service per version, from bookinfo-versions.yaml
          port: 9080
          weight: 90        # 90 parts out of (90 + 10)
        - name: reviews-v3
          port: 9080
          weight: 10        # 10 parts out of (90 + 10)
```

Three details:
- **Backends are Services.** The Gateway API routes to Services, not to pods, so each version needs its own Service. That's what `bookinfo-versions.yaml` (week 16) created: `reviews-v1`, `reviews-v2`, `reviews-v3`, each selecting pods with one `version` label.
- **Weights are relative, not percentages.** Each backend gets `its weight / sum of weights`. 9 and 1 is the same as 90 and 10; 1 and 1 is 50/50; weight 0 means "none".
- **The waypoint does the splitting.** The client calls `reviews` as always; the waypoint reads the route, picks a backend per request, and forwards there. No waypoint, no split (the silent no-op from week 16).

#### Measuring: what "roughly 10%" looks like
You'll measure 100 requests at each step. Random choice wobbles: at 90/10, seeing anywhere from about 4 to 16 v3 answers in 100 is normal. A count of 0, or 40, means something's wrong. If you want a steadier number, measure 300 or 500 requests.

#### Rollback, the git way
Each weight change is one commit. Undoing a step is `git revert <commit>`, which makes a *new* commit that reverses the old one, then re-applying. The history keeps both the step and its undoing, so you can see what happened and when. Phase 7's GitOps tools do exactly this automatically.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Canary release | Send a small share of real traffic to a new version, increase while it behaves |
| Weight | A backend's relative share: `weight / sum of weights` |
| Promote | Increase the new version's share |
| `git revert` | Make a new commit that undoes an earlier one |

### Do
1. **Start the branch and set the stage:**
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-05/week-18-traffic
   mkdir -p apps/bookinfo/routing
   kubectl config use-context lab-kubeadm
   istioctl waypoint list -n default
   kubectl get svc | grep reviews
   kubectl delete httproute reviews --ignore-not-found              # week 16's header route
   kubectl delete authorizationpolicy,requestauthentication --all -n default
   ```
   You should see the `waypoint` listed, and four `reviews` Services (`reviews`, `reviews-v1`, `-v2`, `-v3`). Week 17's allow-list would block this week's test clients (`curl` calling `reviews` directly, and `fortio` on Day 4), so the policies come off; they're safe in git. Strict mTLS stays.

   Week 16's header route is also in `apps/bookinfo/base/`. Remove it from there so the base can't bring it back and fight today's route: delete `reviews-route.yaml`, remove its line from `apps/bookinfo/base/kustomization.yaml`, and check the base now contains only one HTTPRoute (the ingress route):
   ```bash
   kubectl kustomize apps/bookinfo/base | grep -c HTTPRoute
   ```
   It should print `1`.

2. **Write the measuring script.** It calls `reviews` 100 times from the `curl` pod and counts which version answered (the reply includes the pod name):
   ```bash drills/istio/split.sh
   #!/bin/bash
   # Usage: drills/istio/split.sh [count] [header]    e.g. drills/istio/split.sh 100 "end-user: jason"
   N=${1:-100}; H=${2:-}
   kubectl exec deploy/curl -- sh -c "for i in \$(seq $N); do curl -s ${H:+-H '$H'} http://reviews:9080/reviews/1; echo; done" | \
     grep -o 'reviews-v[0-9]' | sort | uniq -c
   ```
   The loop runs *inside* the pod, so it's one `kubectl exec` instead of 100. `\$(seq $N)` is escaped so the pod's shell, not yours, runs `seq`. `${H:+-H '$H'}` adds a header option only when you pass a second argument. Run it before any route:
   ```bash
   chmod +x drills/istio/split.sh && drills/istio/split.sh
   ```
   ```text Expected output, roughly
        34 reviews-v1
        31 reviews-v2
        35 reviews-v3
   ```
   With no route, the `reviews` Service spreads requests over all three versions. If it prints nothing, run one request by hand and read the error:
   ```bash
   kubectl exec deploy/curl -- curl -s http://reviews:9080/reviews/1
   ```

3. **Apply the 90/10 canary.** Type the annotated route into `apps/bookinfo/routing/reviews-canary.yaml`, apply and measure:
   ```bash
   kubectl apply -f apps/bookinfo/routing/reviews-canary.yaml
   kubectl get httproute reviews -o jsonpath='{range .status.parents[*].conditions[*]}{.type}={.status}{"\n"}{end}'
   drills/istio/split.sh
   ```
   You should see `Accepted=True` and `ResolvedRefs=True`, then:
   ```text Expected output, roughly
        91 reviews-v1
         9 reviews-v3
   ```
   No v2 at all, and roughly 10% v3. Commit this step:
   ```bash
   git add apps drills && git commit -m "feat: reviews canary v3 at 10%"
   ```

4. **Promote in steps: 50/50, then 0/100.** Edit the weights, apply, measure, commit, each time:
   ```bash
   # after editing weights to 50 and 50:
   kubectl apply -f apps/bookinfo/routing/reviews-canary.yaml && drills/istio/split.sh
   git add apps/bookinfo/routing && git commit -m "feat: reviews canary v3 at 50%"
   # after editing weights to 0 and 100:
   kubectl apply -f apps/bookinfo/routing/reviews-canary.yaml && drills/istio/split.sh
   git add apps/bookinfo/routing && git commit -m "feat: reviews canary v3 at 100%"
   ```
   You should see roughly 50/50, then only `reviews-v3`. Refresh the product page in the browser: red stars every time.

5. **Break it: a backend that doesn't exist.** Change `reviews-v3` to `reviews-v4` in the file (keep weights 50/50 so you can see both halves), apply, then:
   ```bash
   kubectl get httproute reviews -o jsonpath='{range .status.parents[*].conditions[*]}{.type}={.status} {.reason}{"\n"}{end}'
   kubectl exec deploy/curl -- sh -c 'for i in $(seq 20); do curl -s -o /dev/null -w "%{http_code}\n" http://reviews:9080/reviews/1; done' | sort | uniq -c
   ```
   You should see `ResolvedRefs=False BackendNotFound`, and about half `200` and half `500`. The share sent to the missing backend **fails**; it isn't quietly moved to the healthy one. That's the Gateway API's rule, and it's why you check route status after every change. Restore the file and re-apply:
   ```bash
   git checkout apps/bookinfo/routing/reviews-canary.yaml
   kubectl apply -f apps/bookinfo/routing/reviews-canary.yaml
   ```

6. **Roll back the git way.** Suppose v3 at 100% turned out badly. Undo the last step:
   ```bash
   git log --oneline -3
   git revert --no-edit HEAD
   kubectl apply -f apps/bookinfo/routing/reviews-canary.yaml && drills/istio/split.sh
   git log --oneline -4
   ```
   You should see the split back at roughly 50/50, and a new commit `Revert "feat: reviews canary v3 at 100%"` on top. The history now tells the whole story, including the rollback. Add your measured splits versus configured weights to `notes/week-18.md`.

### Check yourself
:::details Why does each version need its own Service for HTTPRoute weights?
`backendRefs` point at Services, not pods. To send traffic to one version only, there must be a Service that selects only that version's pods.
:::

:::details What happens to the share of traffic sent to a backend that doesn't exist?
It fails with HTTP 500, and the route's `ResolvedRefs` condition becomes `False` with reason `BackendNotFound`. It is not redirected to the other backends.
:::

:::details Weights 3 and 1: what split is that?
75% and 25%. Each backend gets its weight divided by the sum (3/4 and 1/4).
:::

:::details Where is the split actually performed in ambient mode?
In the waypoint for the `reviews` Service. The caller just calls `reviews`; the waypoint picks a backend for each request.
:::

Docs: shift gwhttp gamma

## Day 2: The same with VirtualService and DestinationRule
Goal: Redo the canary and header routing with Istio's own API, and record what's different.

:::note
**Outside reading needed today: none.** Everything you need is on this page. One optional check: if `istioctl analyze` warns that VirtualService support in waypoints is limited in your release, the Istio page "Configure waypoint proxies" explains what's covered.
:::

### Learn (30 min)

#### Istio's own routing API: two objects instead of one
Before the Gateway API existed, Istio had its own routing objects, and most Istio material you'll find online uses them. They split the job in two:

- A **DestinationRule** describes a *destination*: "the `reviews` service comes in these flavours (**subsets**), and here's how to treat connections to it (load balancing, connection limits, health checks)". It doesn't route anything by itself.
- A **VirtualService** describes *routing*: "requests to `reviews` that match X go to subset v2, the rest are split 90/10", plus timeouts, retries and fault injection.

The restaurant version: the DestinationRule is the menu ("reviews comes as v1, v2 or v3"); the VirtualService is the waiter's instructions ("Jason always gets v2, everyone else mostly v1").

#### Subsets: versions without extra Services
A subset picks pods **by label**, behind the one `reviews` Service:

```yaml A DestinationRule with subsets, annotated (part of destination-rule-all.yaml)
apiVersion: networking.istio.io/v1
kind: DestinationRule
metadata:
  name: reviews
spec:
  host: reviews             # the Service this describes (short name = same namespace)
  subsets:
    - name: v1              # a name you'll use in VirtualServices...
      labels:
        version: v1         # ...for the reviews pods labelled version=v1
    - name: v2
      labels:
        version: v2
    - name: v3
      labels:
        version: v3
```

So Istio's API needs **no** per-version Services: the `version` label on the pods is enough. The Gateway API can only route to Services, which is why week 16 applied `bookinfo-versions.yaml`.

#### The VirtualService, annotated
```yaml apps/bookinfo/routing/reviews-vs.yaml, annotated
apiVersion: networking.istio.io/v1
kind: VirtualService
metadata:
  name: reviews
  namespace: default
spec:
  hosts:
    - reviews               # apply to requests addressed to the reviews Service
  http:                     # a LIST of rules, checked top to bottom; first match wins
    - match:
        - headers:
            end-user:
              exact: jason  # rule 1: header end-user is exactly "jason"...
      route:
        - destination:
            host: reviews
            subset: v2      # ...goes to subset v2 (defined in the DestinationRule)
    - route:                # rule 2: no match block = matches everything left
        - destination:
            host: reviews
            subset: v1
          weight: 90        # VirtualService weights are percentages and should add up to 100
        - destination:
            host: reviews
            subset: v3
          weight: 10
```

**Order matters.** The VirtualService checks its `http` rules from the top and uses the **first** that matches. A rule with no `match` matches everything, so it must come last, or nothing below it ever runs. Step 4 breaks this on purpose.

#### Mapping one API onto the other
| Job | Gateway API (HTTPRoute) | Istio (VirtualService + DestinationRule) |
|---|---|---|
| Name versions | One Service per version | Subsets by pod label in a DestinationRule |
| Attach to mesh traffic | `parentRefs` → Service | `hosts: [reviews]` |
| Weights | `weight` on `backendRefs` (relative) | `weight` on `route` destinations (percent) |
| Header match | `matches[].headers[]` with `name`/`value` | `match[].headers.<name>.exact` |
| Rule order | Most specific match wins, by spec rules | First matching rule in the list wins |
| Destination settings | Not part of the route | DestinationRule `trafficPolicy` |

#### In ambient mode
VirtualServices are applied by the waypoint, just like HTTPRoutes. Istio's ambient documentation has, in recent releases, described VirtualService support in waypoints as more limited than Gateway API support, and recommends the Gateway API. Everything today is in the supported core, but check `istioctl analyze` output after each apply.

#### Words you just met
| Word | Plain meaning |
|---|---|
| DestinationRule | Istio object describing a destination: subsets and traffic policy |
| Subset | A named group of a Service's pods, chosen by label |
| VirtualService | Istio object with routing rules for a host: matches, weights, timeouts, retries, faults |
| First match wins | A VirtualService uses the first rule in its list that matches the request |

### Do
1. **Remove the HTTPRoute and apply DestinationRules with subsets** for all Bookinfo services (the sample file has them):
   ```bash
   kubectl delete httproute reviews
   kubectl apply -f ~/istio-1.32.*/samples/bookinfo/networking/destination-rule-all.yaml
   kubectl get destinationrules
   ```
   You should see four DestinationRules: `details`, `productpage`, `ratings`, `reviews`. Run `drills/istio/split.sh`: the split is back to roughly a third each. DestinationRules alone change nothing; they only name the subsets.

   Copy the sample into your repo so it's not only in the download folder:
   ```bash
   cp ~/istio-1.32.*/samples/bookinfo/networking/destination-rule-all.yaml apps/bookinfo/routing/
   ```

2. **Write `reviews-vs.yaml`** from the annotated version above. Apply it and test both paths:
   ```bash
   kubectl apply -f apps/bookinfo/routing/reviews-vs.yaml
   drills/istio/split.sh
   drills/istio/split.sh 20 "end-user: jason"
   istioctl analyze -n default
   ```
   You should see roughly 90 `reviews-v1` and 10 `reviews-v3`, then 20 `reviews-v2` for Jason, and `✔ No validation issues found` (or warnings to read and note). If everything is still split three ways, the waypoint isn't applying the VirtualService: check `istioctl waypoint list -n default` and the namespace's `use-waypoint` label.

3. **See it from the browser.** Open the product page through the gateway, click **Sign in** and log in as `jason` with any password. You should see black stars (v2) every time you refresh. `productpage` copies the logged-in user into an `end-user` header on its call to `reviews`, so the same rule catches it. Sign out: mostly no stars, now and then red ones.

4. **Break it: put the catch-all first.** Edit `reviews-vs.yaml` and move the second rule (the one with no `match`) above the Jason rule. Apply and measure Jason:
   ```bash
   kubectl apply -f apps/bookinfo/routing/reviews-vs.yaml
   drills/istio/split.sh 20 "end-user: jason"
   istioctl analyze -n default
   ```
   Jason now gets the 90/10 split like everyone else. The catch-all matches every request, so the evaluation never reaches his rule. `istioctl analyze` may or may not warn about an unreachable rule; either way the measurement shows it. Put the order back, re-apply and re-measure.

5. **Look at what the waypoint built** (optional but useful):
   ```bash
   istioctl proxy-config routes deploy/waypoint | grep -i reviews
   ```
   You should see a route entry for `reviews.default.svc.cluster.local:9080`. This is the Envoy configuration istiod generated from your VirtualService. Add `-o json` to see the full rules if you're curious. If the command complains, your release may need the pod name instead:
   ```bash
   istioctl proxy-config routes $(kubectl get pod -l gateway.networking.k8s.io/gateway-name=waypoint -o name)
   ```

6. **Start `notes/routing-apis.md`** with the first rows: how each API names versions, where weights live and what they mean, how header matches are written, and how rule order works. The table in Learn is a start; write it in your own words.

7. **Commit:**
   ```bash
   git add . && git commit -m "feat: reviews routing with VirtualService and DestinationRule"
   ```

### Check yourself
:::details How does a DestinationRule subset choose pods?
By pod labels (here `version: v1` and so on), among the pods behind the Service named in `host`.
:::

:::details Why did swapping the rules change Jason's results?
A VirtualService uses the first rule that matches. With the no-match catch-all first, every request matched it, so Jason's header rule below it was never reached.
:::

:::details What does the Gateway API need that subsets avoid?
A separate Service per version (`reviews-v1`, `-v2`, `-v3`), because HTTPRoute `backendRefs` can only point at Services.
:::

:::details Does applying a DestinationRule with subsets change where traffic goes?
No. It only names the subsets (and sets traffic policy). Routing changes when a VirtualService refers to those subsets.
:::

Docs: itm vsref drref

## Day 3: Timeouts and fault injection
Goal: Inject delays and errors into Bookinfo, watch how the app copes, and fix the behaviour with timeouts.

:::note
**Outside reading needed today: none.** Everything you need, including the Bookinfo timeout numbers that make today's lab work, is on this page.
:::

### Learn (25 min)

#### The problem: slow is worse than broken
When a service is *down*, callers get an error straight away and can do something about it: show a message, try another copy. When a service is *slow*, every caller sits waiting, holding a connection and a thread. If enough callers wait long enough, they run out of threads too, and the slowness spreads up the chain until the whole app hangs. One slow database can freeze a website.

Two tools deal with this:
- A **timeout** says "if the answer hasn't come back in N seconds, give up and treat it as a failure". It turns a slow, hanging call into a quick, visible error.
- **Fault injection** makes the proxy delay or fail requests *on purpose*, so you can find out how your app behaves when a dependency goes slow or broken, on a Tuesday afternoon, instead of finding out during a real outage at 3 a.m.

Analogy: a fire drill. You set off the alarm on purpose (fault injection) to check everyone knows the way out, and the rule "leave after 2 minutes even if you haven't found your coat" is the timeout. Where it breaks down: a fire drill affects everyone, while an injected fault can be aimed at one user (today, Jason) or a share of requests.

#### Where a timeout belongs
A timeout belongs on the **caller's** side of a call: it's the caller who is waiting, and the caller who has to decide what to do next. In the mesh, you put it on the route *to* a service: "requests going to `reviews` get 1 second". The proxy handling those requests starts a clock; if `reviews` hasn't answered when it runs out, the proxy cancels the request and returns `504 Gateway Timeout` to the caller.

#### Bookinfo's built-in trap
Bookinfo was written with a timeout mismatch on purpose, so you can find it with fault injection:

```text
browser ──► productpage ──► reviews-v2 ──► ratings
             waits about 3s     waits up to 10s
             for reviews,       for ratings
             then retries once
             (about 6s in all)
```

`productpage` gives up on `reviews` after about 6 seconds in total (a 3-second timeout plus one retry). But `reviews-v2` will wait up to 10 seconds for `ratings`. So if `ratings` takes 7 seconds, `reviews-v2` is still patiently waiting when `productpage` has already given up. The user sees the whole reviews panel fail, not just the stars. These numbers are hard-coded in the sample apps. (`reviews-v3` waits only 2.5 seconds for ratings, and `reviews-v1` never calls ratings at all, which matters in step 5.)

The lesson: timeouts along a chain should get *shorter* as you go deeper. The innermost call should give up first, so the outer one still has time to react.

#### The fault, annotated
Fault injection is an Istio-only feature: it lives in a VirtualService. The Gateway API has no fault injection at all.

```yaml A delay for Jason's requests to ratings, annotated
apiVersion: networking.istio.io/v1
kind: VirtualService
metadata:
  name: ratings
  namespace: default
spec:
  hosts: [ratings]              # requests addressed to the ratings Service
  http:
    - match:
        - headers:
            end-user:
              exact: jason      # only requests carrying end-user: jason
      fault:
        delay:
          percentage: {value: 100.0}   # delay 100% of the matching requests...
          fixedDelay: 7s               # ...by 7 seconds, then send them on
      route:
        - destination: {host: ratings, subset: v1}
    - route:                    # everyone else: normal, no fault
        - destination: {host: ratings, subset: v1}
```

The `end-user` header reaches `ratings` because `productpage` adds it for a logged-in user and `reviews` passes it along. An **abort** looks the same with `abort` instead of `delay`: `abort: {percentage: {value: 50.0}, httpStatus: 500}` answers half the matching requests with a 500 without ever calling `ratings`.

#### The timeout, in each API
```yaml VirtualService: timeout per http rule
  http:
    - route:
        - destination: {host: reviews, subset: v2}
      timeout: 1s               # whole request, including any retries
```

```yaml HTTPRoute: timeouts per rule
  rules:
    - backendRefs:
        - name: reviews-v2
          port: 9080
      timeouts:
        request: 1s             # whole request, as seen by the client
```

HTTPRoute `timeouts` became part of the Gateway API standard channel in v1.2, so the week 16 install has it. To check your cluster knows the field:

```bash
kubectl explain httproute.spec.rules.timeouts
```

If it says the field doesn't exist, your CRDs are older; note it and keep the timeout in a VirtualService.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Timeout | How long the caller waits before giving up and calling it a failure |
| Fault injection | The proxy deliberately delays or fails requests, to test how callers cope |
| Delay fault | Hold the request for a fixed time, then forward it |
| Abort fault | Answer with an error code straight away, without forwarding |
| `504 Gateway Timeout` | What a proxy returns when its timeout runs out |
| Cascading failure | Slowness or errors in one service spreading to everything that calls it |

### Do
1. **Check your starting point.** Yesterday's `reviews` VirtualService (Jason to v2, everyone else 90/10 v1/v3) and the DestinationRules should still be applied:
   ```bash
   kubectl get virtualservice,destinationrule
   kubectl get httproute
   ```
   You should see a VirtualService `reviews` and four DestinationRules, and only the ingress HTTPRoute (`bookinfo`), not one called `reviews`. If a `reviews` HTTPRoute is back, delete it so only one API controls `reviews`:
   ```bash
   kubectl delete httproute reviews
   ```

2. **Inject a 7-second delay for Jason.** Type the annotated fault into `apps/bookinfo/routing/ratings-fault.yaml` and apply it, then time a call to `reviews` as Jason, straight from the `curl` pod:
   ```bash
   kubectl apply -f apps/bookinfo/routing/ratings-fault.yaml
   kubectl exec deploy/curl -- curl -s -o /dev/null -H 'end-user: jason' \
     -w '%{http_code} %{time_total}\n' http://reviews:9080/reviews/1
   ```
   You should see something like:
   ```text
   200 7.04
   ```
   `reviews-v2` waited 7 seconds for `ratings` (it's willing to wait 10) and then answered normally. Slow, but successful. If you see `200 0.02`, the fault didn't apply. Check for mistakes, and check that the `ratings` Service still goes through the waypoint (it should show `waypoint` in the WAYPOINT column):
   ```bash
   istioctl analyze -n default
   istioctl ztunnel-config workloads | grep ratings
   ```

3. **Now look at the page as Jason.** Open the product page (`http://$GWIP/productpage`), sign in as `jason` (any password) and refresh. The page takes about 6 seconds, then shows the reviews panel replaced by:
   ```text
   Error fetching product reviews!
   Sorry, product reviews are currently unavailable for this book.
   ```
   That's the trap from Learn: `productpage` gave up on `reviews` after about 6 seconds, while `reviews` was still waiting for `ratings`. Write the explanation in `notes/week-18.md` in your own words, using the 6-second and 10-second numbers. Sign out: the page is fast again, because the fault only matches Jason.

4. **Swap the delay for an abort.** In `ratings-fault.yaml`, replace the `delay:` block with:
   ```yaml
         fault:
           abort:
             percentage: {value: 50.0}
             httpStatus: 500
   ```
   Apply it, and refresh the page as Jason several times. You should see the reviews panel every time, but about half the time the stars are replaced by `Ratings service is currently unavailable`. An error from `ratings` is handled gracefully by `reviews`; a *slow* `ratings` broke the whole panel. Fast failures are friendlier than slow ones. Check from the command line too:
   ```bash
   kubectl exec deploy/curl -- sh -c 'for i in $(seq 10); do curl -s -H "end-user: jason" http://reviews:9080/reviews/1 | grep -o "Ratings service is currently unavailable\|\"stars\": [0-9]" | head -1; done' | sort | uniq -c
   ```
   You should see roughly half of each, something like `5 "stars": 5` and `5 Ratings service is currently unavailable` (the exact text of a successful line may differ; what matters is the mix).

5. **Add a timeout with the VirtualService.** Make `ratings` slow for *everyone*: edit `ratings-fault.yaml` so it has a single rule with no `match`, a `delay` of `fixedDelay: 2s` at 100%, and the route to subset `v1`. Then add `timeout: 1s` to **both** rules in `reviews-vs.yaml` (same indentation as `route:`). Apply both and measure Jason, who goes to `reviews-v2`:
   ```bash
   kubectl apply -f apps/bookinfo/routing/ratings-fault.yaml -f apps/bookinfo/routing/reviews-vs.yaml
   kubectl exec deploy/curl -- curl -s -H 'end-user: jason' \
     -w '\n%{http_code} %{time_total}\n' http://reviews:9080/reviews/1
   ```
   You should see roughly:
   ```text
   upstream request timeout
   504 1.01
   ```
   The waypoint gave up after 1 second and answered for `reviews` with a 504 and the body `upstream request timeout`. Without the timeout this call took about 2 seconds. Why Jason? `reviews-v1` never calls `ratings`, so the 90% of non-Jason traffic going to v1 would come back fast and teach you nothing. If you still see a 200 after 2 seconds, the timeout isn't in the rule that matched: check it's in the Jason rule and re-apply.

6. **Do the timeout with the Gateway API instead.** Remove the VirtualService for `reviews` and put an HTTPRoute in its place (the `ratings` fault stays, because only a VirtualService can inject it, and it's on a different Service, so the two APIs don't overlap):
   ```bash
   kubectl delete virtualservice reviews
   ```
   ```yaml apps/bookinfo/routing/reviews-timeout.yaml
   apiVersion: gateway.networking.k8s.io/v1
   kind: HTTPRoute
   metadata:
     name: reviews
     namespace: default
   spec:
     parentRefs:
       - group: ""
         kind: Service
         name: reviews
         port: 9080
     rules:
       - backendRefs:
           - name: reviews-v2      # v2 calls ratings, so the delay shows
             port: 9080
         timeouts:
           request: 1s
   ```
   ```bash
   kubectl apply -f apps/bookinfo/routing/reviews-timeout.yaml
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code} %{time_total}\n' http://reviews:9080/reviews/1
   ```
   You should see `504 1.0…` again, this time with no header needed, because every request goes to v2. Add a row to `notes/routing-apis.md`: timeouts exist in both APIs (`timeout` on a VirtualService rule, `timeouts.request` on an HTTPRoute rule), fault injection only in Istio's.

7. **Clean up and commit.** Remove the fault and the timeout route, and put yesterday's VirtualService back so Day 4 starts from a known state:
   ```bash
   kubectl delete virtualservice ratings
   kubectl delete httproute reviews
   git checkout apps/bookinfo/routing/reviews-vs.yaml     # drop the timeout edit, if you prefer not to keep it
   kubectl apply -f apps/bookinfo/routing/reviews-vs.yaml
   drills/istio/split.sh 20 "end-user: jason"
   ```
   You should see 20 `reviews-v2`. Keep `ratings-fault.yaml` and `reviews-timeout.yaml` in git as examples, but don't let them be applied by accident: move them to `apps/bookinfo/routing/examples/`. Then commit:
   ```bash
   mkdir -p apps/bookinfo/routing/examples
   git mv apps/bookinfo/routing/ratings-fault.yaml apps/bookinfo/routing/reviews-timeout.yaml apps/bookinfo/routing/examples/ 2>/dev/null || \
     mv apps/bookinfo/routing/ratings-fault.yaml apps/bookinfo/routing/reviews-timeout.yaml apps/bookinfo/routing/examples/
   git add apps notes && git commit -m "feat: fault injection and timeouts"
   ```
   (`git mv` only works on files git already knows; the `||` falls back to a plain `mv` for new files.)

**Break/fix.** Predict before you test: with the 7-second delay on `ratings` for Jason (step 2), what does the page show with no timeout on `reviews`, and what does it show with a 1-second timeout on `reviews`?

:::details Break/fix answer (try it first)
With no timeout of your own, the page takes about 6 seconds and then shows `Sorry, product reviews are currently unavailable`, because `productpage`'s own 3-second timeout (plus one retry) runs out while `reviews` waits for `ratings`. With a 1-second timeout on `reviews`, the same error appears after about 2 seconds (productpage gets a 504, retries once, gets another 504, and shows the same message). Same outcome for the user, but much faster, and nothing sits waiting for 6 seconds holding connections. That's what a timeout buys you: slowness turned into a fast, visible failure. Retries (Day 4) can hide this or make it worse.
:::

### Check yourself
:::details Why did a 7-second delay on ratings break the whole reviews panel, not just the stars?
`productpage` gives up on `reviews` after about 6 seconds, but `reviews-v2` waits up to 10 seconds for `ratings`. With a 7-second delay, `productpage` gave up first, so it had no reviews to show at all.
:::

:::details On which side of a call does a timeout belong, and why?
The caller's side. The caller is the one waiting, and it must decide what to do when the answer doesn't come. In the mesh you set it on the route to the service being called.
:::

:::details Which API can inject faults, and which can't?
Only Istio's VirtualService (`fault.delay` and `fault.abort`). The Gateway API has timeouts but no fault injection.
:::

:::details Why did step 5 test as Jason?
Jason goes to `reviews-v2`, which calls `ratings`. Most other requests go to `reviews-v1`, which never calls `ratings`, so the delay and the timeout would never show.
:::

:::details What does a waypoint return when its timeout runs out?
HTTP `504` with the body `upstream request timeout`.
:::

Docs: fault timeouts gwhttp

## Day 4: Retries and circuit breaking
Goal: Configure retries, then trip a circuit breaker under load and watch it protect a service.

:::note
**Outside reading needed today: none.** The settings, the expected load-test output and how to read it are all on this page.
:::

### Learn (25 min)

#### Retries: try again, but not forever
Some failures are flukes: a pod restarted at the wrong moment, a connection dropped. Sending the same request again a moment later often just works. A **retry** policy tells the proxy to do that for you: "if the answer is a 5xx error or the connection failed, try again, up to N times, giving each try at most T seconds".

The danger is what retries do in a *real* outage. If `ratings` is overloaded and every caller retries 3 times, `ratings` suddenly gets up to 4 times the traffic at the worst possible moment. Stack retries on several layers (the browser retries, `productpage` retries, the mesh retries) and the numbers multiply. So: keep attempts low, set a **per-try timeout** so one stuck try can't eat the whole budget, and only retry errors that are likely to be flukes.

```yaml Retries in a VirtualService, annotated
  http:
    - route:
        - destination: {host: httpbin}
      retries:
        attempts: 3                    # up to 3 retries after the first try
        perTryTimeout: 2s              # each try gets at most 2 seconds
        retryOn: 5xx,connect-failure   # retry on any 5xx answer, or a failed connection
```

Istio already retries by default, even with no VirtualService: 2 retries for connection failures and some `503` answers. Keep that in mind when you count attempts in step 5. (Defaults can change between releases, so check yours if the numbers don't match.)

#### Circuit breaking: stop hammering a struggling service
In your house, a circuit breaker cuts the power when too much current flows, so the wiring doesn't catch fire. A mesh circuit breaker does the same for a service: when too many requests are piling up, extra ones are **refused at once** with a `503`, instead of being queued until everything times out. The caller gets a fast "no", and the service gets breathing room. (Where the analogy breaks: a house breaker stays off until you flip it; the mesh one lets requests through again as soon as the pile shrinks.)

Istio has two kinds, both in the **DestinationRule** (it describes how to treat the *destination*, so it applies whichever API does the routing):

- **`connectionPool`**: limits. "At most 1 connection to httpbin, at most 1 request waiting in the queue." Request number 3 gets a `503` immediately.
- **`outlierDetection`**: ejection. "If one httpbin pod returns 5xx errors N times in a row, stop sending it traffic for a while." The other pods take the load. It's like a shop manager sending home a cashier who keeps getting the change wrong.

```yaml A circuit breaker for httpbin, annotated
apiVersion: networking.istio.io/v1
kind: DestinationRule
metadata:
  name: httpbin
  namespace: default
spec:
  host: httpbin
  trafficPolicy:
    connectionPool:
      tcp:
        maxConnections: 1          # at most 1 connection open to httpbin
      http:
        http1MaxPendingRequests: 1 # at most 1 request waiting for a connection
        maxRequestsPerConnection: 1  # don't reuse a connection for a second request
    outlierDetection:
      consecutive5xxErrors: 1      # one 5xx in a row is enough to eject a pod (very aggressive)
      interval: 1s                 # check every second
      baseEjectionTime: 3m         # ejected pods stay out for 3 minutes
      maxEjectionPercent: 100      # allowed to eject ALL pods (dangerous, see step 6)
```

These limits are absurdly low on purpose, so a tiny load test trips them.

#### In ambient mode, the limit is shared
With sidecars (week 19), every client pod has its own proxy with its own counters. In ambient, requests to `httpbin` go through the one `waypoint`, so the limits are counted *there*, for all callers together. "Max 1 connection" means 1 for the whole namespace's traffic, not 1 per client.

#### How you'll see it
`fortio` is a load generator: it sends N requests over C parallel connections and prints a summary. The line to read:

```text
Code 200 : 19 (63.3 %)
Code 503 : 11 (36.7 %)
```

19 got through, 11 were refused by the breaker. Envoy also counts every refusal: the waypoint's `upstream_rq_pending_overflow` counter goes up by one for each request turned away because the queue was full.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Retry | The proxy resends a failed request for you |
| Per-try timeout | The time limit for each single attempt |
| Circuit breaker | Refuse extra requests at once instead of queueing them |
| `connectionPool` | DestinationRule limits on connections and waiting requests |
| `outlierDetection` | DestinationRule rule that ejects pods that keep failing |
| Ejection | Taking one pod out of the load-balancing pool for a while |
| fortio | Istio's load-testing tool: sends requests and summarises the answers |

### Do
1. **Deploy `httpbin` and `fortio`** from the Istio samples. `httpbin` is a test web server that answers whatever you ask (`/status/503` returns a 503, `/delay/3` waits 3 seconds); `fortio` generates load. Keep both after today: week 19 uses this `fortio` again.
   ```bash
   cd ~/istio-1.32.*
   kubectl apply -f samples/httpbin/httpbin.yaml
   kubectl apply -f samples/httpbin/sample-client/fortio-deploy.yaml
   kubectl wait pod -l app=fortio --for=condition=Ready --timeout=120s
   kubectl wait pod -l app=httpbin --for=condition=Ready --timeout=120s
   cd ~/k8s-lab
   kubectl exec deploy/fortio-deploy -c fortio -- /usr/bin/fortio curl -quiet http://httpbin:8000/get | head -5
   ```
   You should see the start of a JSON reply, something like:
   ```text
   {
     "args": {},
     "headers": {
       "Accept-Encoding": [
   ```
   If `kubectl wait` times out, these show why (usually an image still pulling):
   ```bash
   kubectl get pods
   kubectl describe pod -l app=fortio
   ```

2. **Measure with no breaker first**, so you have something to compare with:
   ```bash
   kubectl exec deploy/fortio-deploy -c fortio -- /usr/bin/fortio load -c 3 -qps 0 -n 30 -loglevel Warning http://httpbin:8000/get 2>&1 | grep 'Code '
   ```
   `-c 3` is three parallel connections, `-qps 0` means "as fast as you can", `-n 30` is 30 requests in total. You should see `Code 200 : 30 (100.0 %)`.

3. **Add the breaker and trip it.** Type the annotated DestinationRule into `apps/bookinfo/routing/httpbin-dr.yaml`, apply it, and run the same load with three connections, then one:
   ```bash
   kubectl apply -f apps/bookinfo/routing/httpbin-dr.yaml
   kubectl exec deploy/fortio-deploy -c fortio -- /usr/bin/fortio load -c 3 -qps 0 -n 30 -loglevel Warning http://httpbin:8000/get 2>&1 | grep 'Code '
   kubectl exec deploy/fortio-deploy -c fortio -- /usr/bin/fortio load -c 1 -qps 0 -n 30 -loglevel Warning http://httpbin:8000/get 2>&1 | grep 'Code '
   ```
   You should see something like:
   ```text
   Code 200 : 18 (60.0 %)
   Code 503 : 12 (40.0 %)
   Code 200 : 30 (100.0 %)
   ```
   With three at once, one is being served, one waits, and the third is refused at once. With one at a time, nothing ever waits, so nothing is refused. The exact split varies run to run. If you get 100% 200 with three connections, the waypoint isn't applying the DestinationRule. Check for mistakes, and check `httpbin` shows the waypoint in the WAYPOINT column:
   ```bash
   istioctl analyze -n default
   istioctl ztunnel-config workloads | grep httpbin
   ```

4. **Read the breaker's counter.** Each refusal is counted in the waypoint's Envoy:
   ```bash
   kubectl exec deploy/waypoint -- pilot-agent request GET stats | grep httpbin | grep pending_overflow
   ```
   You should see a line something like:
   ```text
   cluster.inbound-vip|8000|http|httpbin.default.svc.cluster.local;.upstream_rq_pending_overflow: 12
   ```
   The number matches the 503s so far (it adds up across runs). The exact cluster name differs between releases; `httpbin` and `pending_overflow` are what to look for. If `pilot-agent` isn't found, name the container:
   ```bash
   kubectl exec deploy/waypoint -c istio-proxy -- pilot-agent request GET stats | grep httpbin | grep pending_overflow
   ```

5. **Add retries and count the attempts.** First see Istio's default behaviour. `httpbin` logs one line per request it receives:
   ```bash
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://httpbin:8000/status/503
   kubectl logs deploy/httpbin --since=30s | grep -c 'status/503'
   ```
   You should see `503`, and probably `3`: one try plus Istio's two default retries. Now write `apps/bookinfo/routing/httpbin-retries.yaml`, a VirtualService for `httpbin` with the retry block from Learn (the full file is in the reference solution below), apply it, wait 30 seconds so the old log lines drop out of the window, and repeat:
   ```bash
   kubectl apply -f apps/bookinfo/routing/httpbin-retries.yaml
   sleep 30
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code} %{time_total}\n' http://httpbin:8000/status/503
   kubectl logs deploy/httpbin --since=20s | grep -c 'status/503'
   ```
   You should see `503` again (it fails every time, so retrying can't fix it) and a count of `4`: one try plus three retries. **One request from the client became four at httpbin.** That's the load multiplication from Learn, measured. If the counts are off by one or two, that's fine; what matters is that it went up. If `grep -c` prints `0`, look at how your httpbin version writes its log lines and adjust the pattern:
   ```bash
   kubectl logs deploy/httpbin --tail=5
   ```

6. **Check whether the Gateway API can do retries on your cluster:**
   ```bash
   kubectl explain httproute.spec.rules.retry 2>&1 | head -5
   ```
   If you see a description of the field, your CRDs include it; if you see `error: field "retry" does not exist`, they don't. HTTPRoute retries have lived in the Gateway API's **experimental** channel, and week 16 installed the **standard** channel, so "does not exist" is the likely answer. Record what you found in `notes/routing-apis.md`: on this cluster, retries live in a VirtualService.

7. **Break it: eject the only pod.** Delete the retries first (they'd keep retrying the 500s), check `httpbin` has a single replica, then send a few errors:
   ```bash
   kubectl delete virtualservice httpbin
   kubectl get deploy httpbin                 # READY 1/1
   for i in 1 2 3; do kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://httpbin:8000/status/500; done
   kubectl exec deploy/curl -- curl -s -w '\n%{http_code}\n' http://httpbin:8000/get
   ```
   You should see `500` (and then `503`s), and the plain `/get` fails too:
   ```text
   no healthy upstream
   503
   ```
   One 5xx was enough to eject the only pod for 3 minutes, and `maxEjectionPercent: 100` allowed ejecting all of them. httpbin itself is perfectly healthy (its pod is `Running`); the waypoint has simply stopped sending it anything. Lesson for real life: with few replicas, use a higher `consecutive5xxErrors` (5 is Istio's default) and a `maxEjectionPercent` below 100. Write that in `notes/mistakes.md`. Then remove the DestinationRule and confirm traffic flows at once:
   ```bash
   kubectl delete destinationrule httpbin
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://httpbin:8000/get
   ```
   You should see `200`.

8. **Commit.** Move the httpbin examples out of the way so they aren't applied with the rest of the routing:
   ```bash
   mkdir -p apps/bookinfo/routing/examples
   mv apps/bookinfo/routing/httpbin-*.yaml apps/bookinfo/routing/examples/
   git add apps notes && git commit -m "feat: retries and circuit breaking for httpbin"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml httpbin-dr.yaml
apiVersion: networking.istio.io/v1
kind: DestinationRule
metadata:
  name: httpbin
  namespace: default
spec:
  host: httpbin
  trafficPolicy:
    connectionPool:
      tcp:
        maxConnections: 1
      http:
        http1MaxPendingRequests: 1
        maxRequestsPerConnection: 1
    outlierDetection:
      consecutive5xxErrors: 1
      interval: 1s
      baseEjectionTime: 3m
      maxEjectionPercent: 100
```
```yaml httpbin-retries.yaml
apiVersion: networking.istio.io/v1
kind: VirtualService
metadata:
  name: httpbin
  namespace: default
spec:
  hosts: [httpbin]
  http:
    - route:
        - destination: {host: httpbin}
      retries:
        attempts: 3
        perTryTimeout: 2s
        retryOn: 5xx,connect-failure
```
:::

### Check yourself
:::details What's the difference between connection pool limits and outlier detection?
`connectionPool` limits how much traffic goes to the service at once and refuses the excess with a fast 503. `outlierDetection` watches each pod's errors and takes misbehaving pods out of the pool for a while.
:::

:::details Why can retries make an outage worse?
Every failed request is sent again, up to `attempts` more times, so a struggling service gets several times its normal traffic exactly when it can least cope. Retries on several layers multiply.
:::

:::details Which object holds circuit breaker settings, whichever routing API you use?
The DestinationRule (`trafficPolicy.connectionPool` and `trafficPolicy.outlierDetection`). It describes the destination, so it applies to traffic routed by an HTTPRoute or a VirtualService.
:::

:::details In ambient mode, whose traffic does "maxConnections: 1" limit?
Everyone's together. The limit is counted in the waypoint, which handles all mesh traffic to `httpbin`, not per client.
:::

:::details Why did the healthy httpbin pod get no traffic in step 7?
Outlier detection ejected it after one 500, and `maxEjectionPercent: 100` allowed ejecting the only pod, so the waypoint had no healthy endpoint left and answered `no healthy upstream`.
:::

Docs: cb drref retries

## Day 5: Ingress routing and TLS at the gateway
Goal: Route north-south traffic at the ingress Gateway: HTTPS termination, an HTTP-to-HTTPS redirect, and a header added on the way in.

:::note
**Outside reading needed today: none.** Everything you need is on this page. You use cert-manager and the `selfsigned` ClusterIssuer from week 11; step 1 recreates the issuer if it's gone.
:::

### Learn (25 min)

#### Two directions of traffic
So far this week you routed **east-west** traffic: service to service, inside the mesh, through the waypoint. Today is **north-south**: traffic coming *into* the cluster from outside, through the ingress Gateway `bookinfo-gateway` you built in week 16.

The same kind of object does both jobs. What decides which is the route's **parent**:

```text
HTTPRoute parentRefs → a Service   (kind: Service)  = mesh rules, applied by the waypoint
HTTPRoute parentRefs → a Gateway   (the default)    = ingress rules, applied by the gateway proxy
```

#### Where TLS starts and stops
Today the browser will talk HTTPS to the gateway. The gateway **terminates** TLS: it holds the certificate and private key, decrypts the request, reads it (so it can route by path and add headers), and then sends it on to `productpage` over the mesh, where ztunnel wraps it in mTLS again.

```text
browser ──HTTPS (your certificate)──► gateway ──mTLS (mesh identity)──► productpage
        "is this really bookinfo.lab.test?"     "is this really the gateway?"
```

Analogy: the gateway is a hotel reception. Guests arrive at the front door (HTTPS, with the hotel's sign proving it's the right hotel). Reception opens the envelope, reads where it's going, sticks on a note ("came in through the front desk"), and passes it to staff over the internal phone system (mTLS). Where it breaks down: a real reception doesn't redirect you round to a different door, which is what the HTTP-to-HTTPS redirect does.

#### The listener, annotated
A Gateway has **listeners**: one per port, protocol and (optionally) hostname. You'll add an HTTPS one:

```yaml The new HTTPS listener in bookinfo-gateway, annotated
    - name: https                 # routes pick this listener with sectionName: https
      protocol: HTTPS
      port: 443
      hostname: bookinfo.lab.test # only for TLS connections asking for this name
      tls:
        mode: Terminate           # decrypt here (Passthrough would forward encrypted bytes)
        certificateRefs:
          - name: bookinfo-tls    # a kubernetes.io/tls Secret...
                                  # ...in the Gateway's own namespace (default)
      allowedRoutes:
        namespaces: {from: Same}
```

The Secret must be in the **same namespace as the Gateway**. (Another namespace is possible, but only with a `ReferenceGrant` in that namespace giving permission.) cert-manager will create and renew it from a `Certificate` object.

#### Filters: changing a request on the way through
HTTPRoute rules can carry **filters** that change the request without any Istio-specific object:

| Filter | What it does |
|---|---|
| `RequestRedirect` | Answer with a redirect (for example `301` to `https://…`) instead of forwarding |
| `RequestHeaderModifier` | Add, set or remove request headers before forwarding |
| `URLRewrite` | Change the path or host before forwarding |
| `RequestMirror` | Send a copy of the request to another backend too, ignoring its answer |

#### Keeping the old address working
Later weeks (and your week 17 test scripts) call `http://$GWIP/productpage` by IP address, with no hostname. So you won't touch the existing `http` listener or the `bookinfo` route. Instead you add a **second** route on the `http` listener that only matches the hostname `bookinfo.lab.test` and redirects it. When two routes on one listener could match, the Gateway API picks the one with the more specific hostname, so:

```text
http://192.168.122.200/productpage            → route bookinfo (no hostname)   → productpage
http://bookinfo.lab.test/productpage          → route bookinfo-redirect          → 301 to https://
https://bookinfo.lab.test/productpage         → route bookinfo-https             → productpage + header
```

#### Istio's older ingress API
Before the Gateway API, Istio did ingress with its own `Gateway` (`networking.istio.io/v1`, same name, different object) plus a VirtualService with a `gateways:` field. You'll see it in older guides. Istio recommends the Gateway API for new work, and that's what you use.

#### Words you just met
| Word | Plain meaning |
|---|---|
| North-south / east-west | Traffic into the cluster / traffic between services inside it |
| Listener | One port + protocol (+ hostname) a Gateway accepts traffic on |
| TLS termination | Decrypting HTTPS at the gateway so it can read and route the request |
| `certificateRefs` | The TLS Secret a listener uses for its certificate and key |
| `sectionName` | In `parentRefs`, which listener of the Gateway a route attaches to |
| SNI | The hostname a client sends at the start of TLS, so the server can pick a certificate |
| Filter | A change an HTTPRoute rule makes to a request: redirect, headers, rewrite, mirror |

### Do
1. **Check cert-manager and get a certificate.** Make sure the issuer from week 11 still exists:
   ```bash
   kubectl get clusterissuer selfsigned
   ```
   You should see `selfsigned   True`. If you get `NotFound`, recreate it with the ClusterIssuer part of week 11's `cert-demo.yaml`:
   ```yaml
   apiVersion: cert-manager.io/v1
   kind: ClusterIssuer
   metadata:
     name: selfsigned
   spec:
     selfSigned: {}
   ```
   Save that to a file and apply it with `kubectl apply -f`. If the `clusterissuer` resource type itself is unknown, cert-manager isn't installed on this cluster: redo week 11 Day 4 step 3 first.

   Then write the Certificate into `apps/bookinfo/base/bookinfo-cert.yaml`:
   ```yaml apps/bookinfo/base/bookinfo-cert.yaml
   apiVersion: cert-manager.io/v1
   kind: Certificate
   metadata:
     name: bookinfo
     namespace: default
   spec:
     secretName: bookinfo-tls          # cert-manager writes the cert and key here
     dnsNames: ["bookinfo.lab.test"]   # the name the certificate is valid for
     issuerRef: {name: selfsigned, kind: ClusterIssuer}
   ```
   ```bash
   kubectl apply -f apps/bookinfo/base/bookinfo-cert.yaml
   kubectl get certificate bookinfo
   kubectl get secret bookinfo-tls
   ```
   You should see `READY True` and a Secret of type `kubernetes.io/tls` with `DATA 3`. If READY stays `False`, the events say why:
   ```bash
   kubectl describe certificate bookinfo
   ```

2. **Add the HTTPS listener.** Open `apps/bookinfo/base/bookinfo-gateway.yaml` (your copy of the sample from week 16) and add the `https` listener from Learn under `listeners:`, leaving the `http` listener exactly as it is. Apply and read the listener status:
   ```bash
   kubectl apply -f apps/bookinfo/base/bookinfo-gateway.yaml
   kubectl get gateway bookinfo-gateway -o jsonpath='{range .status.listeners[*]}{.name}: {range .conditions[*]}{.type}={.status} {end}{"\n"}{end}'
   ```
   You should see something like:
   ```text
   http: Accepted=True Programmed=True ResolvedRefs=True
   https: Accepted=True Programmed=True ResolvedRefs=True
   ```
   `ResolvedRefs=True` on `https` means the gateway found and could read `bookinfo-tls`. Also check the Service:
   ```bash
   kubectl get svc bookinfo-gateway-istio
   ```
   PORT(S) now includes `443`. The address stays the same.

3. **Write the two new routes** into `apps/bookinfo/base/bookinfo-https-routes.yaml`. The second one also sends `/headers` to `httpbin` (deployed yesterday), because httpbin echoes back the headers it received, which lets you *see* the header the gateway adds:
   ```yaml apps/bookinfo/base/bookinfo-https-routes.yaml
   apiVersion: gateway.networking.k8s.io/v1
   kind: HTTPRoute
   metadata:
     name: bookinfo-redirect
     namespace: default
   spec:
     parentRefs:
       - name: bookinfo-gateway
         sectionName: http            # attach to the plain HTTP listener only
     hostnames: ["bookinfo.lab.test"] # only requests for this name; by-IP requests keep using route bookinfo
     rules:
       - filters:
           - type: RequestRedirect
             requestRedirect:
               scheme: https          # same host and path, but https://
               statusCode: 301        # "moved permanently"
   ---
   apiVersion: gateway.networking.k8s.io/v1
   kind: HTTPRoute
   metadata:
     name: bookinfo-https
     namespace: default
   spec:
     parentRefs:
       - name: bookinfo-gateway
         sectionName: https           # attach to the HTTPS listener
     hostnames: ["bookinfo.lab.test"]
     rules:
       - matches:
           - path: {type: Exact, value: /productpage}
           - path: {type: PathPrefix, value: /static}
           - path: {type: Exact, value: /login}
           - path: {type: Exact, value: /logout}
           - path: {type: PathPrefix, value: /api/v1/products}
         filters:
           - type: RequestHeaderModifier
             requestHeaderModifier:
               add:
                 - name: x-entry
                   value: lab-gateway
         backendRefs:
           - name: productpage
             port: 9080
       - matches:
           - path: {type: PathPrefix, value: /headers}
         filters:                     # filters are per rule, so repeat it here
           - type: RequestHeaderModifier
             requestHeaderModifier:
               add:
                 - name: x-entry
                   value: lab-gateway
         backendRefs:
           - name: httpbin
             port: 8000
   ```
   ```bash
   kubectl apply -f apps/bookinfo/base/bookinfo-https-routes.yaml
   kubectl get httproute
   ```
   You should see three routes: `bookinfo`, `bookinfo-redirect` and `bookinfo-https`. For each new one, check its status the same way as on Day 1:
   ```bash
   kubectl get httproute bookinfo-https -o jsonpath='{range .status.parents[*].conditions[*]}{.type}={.status}{"\n"}{end}'
   ```
   It should print `Accepted=True` and `ResolvedRefs=True`. Repeat for `bookinfo-redirect`.

4. **Test all three paths from the host.** `--resolve` tells curl "for `bookinfo.lab.test` on port 443, connect to this IP", so you don't need DNS yet, and curl still sends the right hostname for SNI:
   ```bash
   GWIP=$(kubectl get svc bookinfo-gateway-istio -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
   curl -s -o /dev/null -w '%{http_code}\n' http://$GWIP/productpage
   curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' -H 'Host: bookinfo.lab.test' http://$GWIP/productpage
   curl -sk --resolve bookinfo.lab.test:443:$GWIP https://bookinfo.lab.test/productpage | grep -o '<title>.*</title>'
   curl -sk --resolve bookinfo.lab.test:443:$GWIP https://bookinfo.lab.test/headers | grep -i -A2 x-entry
   ```
   You should see roughly:
   ```text
   200
   301 https://bookinfo.lab.test/productpage
   <title>Simple Bookstore App</title>
       "X-Entry": [
         "lab-gateway"
       ]
   ```
   Line by line: by IP still works (the old route); by name over HTTP is redirected; HTTPS serves the page; and httpbin saw the header the gateway added. `-k` tells curl to accept the self-signed certificate. If the HTTPS call fails with `SSL_ERROR_SYSCALL` or a handshake error, the listener isn't programmed: go back to step 2's status. A `404` on HTTPS means the route didn't attach: check `bookinfo-https`'s status.

5. **Look at the certificate the gateway serves:**
   ```bash
   openssl s_client -connect $GWIP:443 -servername bookinfo.lab.test </dev/null 2>/dev/null | \
     openssl x509 -noout -ext subjectAltName -dates
   ```
   You should see something like:
   ```text
   X509v3 Subject Alternative Name: critical
       DNS:bookinfo.lab.test
   notBefore=Dec 17 10:02:11 2026 GMT
   notAfter=Mar 17 10:02:11 2027 GMT
   ```
   That's the certificate cert-manager issued (90 days by default; cert-manager renews it before it expires). `-servername` is the SNI. Try it without `-servername`: the handshake fails or returns nothing, because the listener only answers for `bookinfo.lab.test`.

6. **Try it in the browser.** Add the name to the host's `/etc/hosts` (use your `$GWIP`):
   ```bash
   echo "$GWIP bookinfo.lab.test" | sudo tee -a /etc/hosts
   ```
   Open `http://bookinfo.lab.test/productpage`. The browser jumps to `https://…` (the redirect) and warns that the certificate isn't trusted, because it's self-signed. Accept the warning for this lab site; the page loads.

7. **Break it: a Secret that doesn't exist.** In `bookinfo-gateway.yaml`, change `bookinfo-tls` to `bookinfo-tls-typo`, apply, and read the status:
   ```bash
   kubectl apply -f apps/bookinfo/base/bookinfo-gateway.yaml
   kubectl get gateway bookinfo-gateway -o jsonpath='{range .status.listeners[*]}{.name}: {range .conditions[*]}{.type}={.status}({.reason}) {end}{"\n"}{end}'
   istioctl analyze -n default
   curl -sk --resolve bookinfo.lab.test:443:$GWIP -o /dev/null -w '%{http_code}\n' https://bookinfo.lab.test/productpage
   ```
   You should see the `https` listener with something like `ResolvedRefs=False(InvalidCertificateRef)` and `Programmed=False`, while `http` stays healthy. The HTTPS curl fails (`000`), but `http://$GWIP/productpage` still works: one bad listener doesn't take down the others. `istioctl analyze` may also point at the missing Secret. The lesson: after changing a Gateway, read the **listener** conditions, not just the top-level ones. Fix it by putting the name back, then apply and re-check. (Don't use `git checkout` here: the HTTPS listener from step 2 isn't committed yet, so it would go too.)
   ```bash
   sed -i 's/bookinfo-tls-typo/bookinfo-tls/' apps/bookinfo/base/bookinfo-gateway.yaml
   kubectl apply -f apps/bookinfo/base/bookinfo-gateway.yaml
   ```

8. **Record and commit.** First take the `/headers` test rule out of `bookinfo-https-routes.yaml` (delete the second `- matches:` block, the one with `httpbin`): `httpbin` isn't part of Bookinfo, and week 21 deploys this base into a new namespace where `httpbin` doesn't exist. Re-apply the file and check `bookinfo-https` still shows `ResolvedRefs=True`. Then add the new files to the base so a future `kubectl apply -k` includes them:
   ```bash
   cd apps/bookinfo/base
   kustomize_add() { grep -q "$1" kustomization.yaml || sed -i "/^resources:/a\  - $1" kustomization.yaml; }
   kustomize_add bookinfo-cert.yaml; kustomize_add bookinfo-https-routes.yaml
   kubectl kustomize . | grep -E '^kind: (Certificate|HTTPRoute|Gateway)'
   cd ~/k8s-lab
   ```
   You should see two `Gateway`s (the ingress and the waypoint), three `HTTPRoute`s and one `Certificate`. (If you prefer, just add the two lines under `resources:` with an editor.) Finish `notes/routing-apis.md` with ingress: listener TLS, redirects and header filters in the Gateway API, versus Istio's own `Gateway` plus a VirtualService with `gateways:`. Then:
   ```bash
   git add apps notes && git commit -m "feat: https ingress with redirect and header filter"
   ```

### Check yourself
:::details What decides whether an HTTPRoute configures ingress or mesh traffic?
Its `parentRefs`. A Gateway as parent makes it an ingress route, applied by the gateway proxy; a Service as parent (`kind: Service`) makes it a mesh route, applied by the waypoint.
:::

:::details Where must the TLS Secret live for a Gateway listener to use it?
In the Gateway's own namespace, unless a `ReferenceGrant` in the Secret's namespace allows the cross-namespace reference.
:::

:::details Which HTTPRoute filter does a redirect, and which adds a header?
`RequestRedirect` for redirects (for example `scheme: https`, `statusCode: 301`); `RequestHeaderModifier` to add, set or remove headers.
:::

:::details Why does http://$GWIP/productpage still return 200 after today?
The original `bookinfo` route on the `http` listener has no hostname, so it still matches requests by IP. The redirect route only matches the hostname `bookinfo.lab.test`, and a more specific hostname wins.
:::

:::details Where does TLS end and mesh mTLS begin on the request path?
The browser's HTTPS ends at the ingress gateway, which decrypts it. From the gateway to `productpage`, the mesh's mTLS (via ztunnel) protects the request.
:::

Docs: igw gwhttp gwtls

## Day 6 (weekend): A canary from git, end to end
Goal: Ship a new version of a service as a canary driven entirely by commits, with a header-based preview, a timeout, and a rollback. Allow about 3 hours.

:::note
**Outside reading needed today: none.** Today puts together Days 1 to 5; every piece is explained on those days and recapped here.
:::

### Learn (15 min)

#### Why do it all again from git?
The Phase 5 gate includes "canary a new version with weighted routing", and the real skill isn't typing one HTTPRoute: it's running a whole release safely. Driving every step by a commit gives you three things for free:
- **A record.** `git log` shows when each step happened and who made it.
- **A rollback that's one command.** `git revert` makes a new commit that undoes a step; apply it and you're back.
- **A cluster that matches the repo.** If someone asks "what's running?", the answer is "what's in `main`".

Think of it like a recipe card that you update before you change the dish. If the dish goes wrong, you look at the card's history and go back one version. (Where it breaks: today *you* run `kubectl apply` after each commit. In Phase 7 a GitOps tool notices the commit and applies it for you.)

#### The release plan
You'll use the Gateway API for the whole canary, because it's what Istio recommends and what ambient is designed around. Four steps, one commit each:

```text
(a) preview   end-user: jason → v3          everyone else → v1
(b) 10%       jason → v3, everyone: 90% v1 / 10% v3, 2-second timeout on every rule
(c) 50%       same, 50 / 50
(d) 100%      same, 0 / 100
```

Between (c) and (d) you'll simulate a bad release with an injected delay, see the damage in your measurements, and roll back with `git revert`.

#### Header match plus weights, annotated
```yaml apps/bookinfo/routing/reviews-canary.yaml at step (b), annotated
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: reviews
  namespace: default
spec:
  parentRefs:
    - group: ""
      kind: Service
      name: reviews
      port: 9080
  rules:
    - matches:                    # rule 1: the tester
        - headers:
            - name: end-user
              value: jason        # exact match is the default type
      backendRefs:
        - name: reviews-v3
          port: 9080
      timeouts:
        request: 2s
    - backendRefs:                # rule 2: everyone else, split by weight
        - name: reviews-v1
          port: 9080
          weight: 90
        - name: reviews-v3
          port: 9080
          weight: 10
      timeouts:
        request: 2s
```

Unlike a VirtualService (Day 2), rule order doesn't matter here: the Gateway API always prefers the rule with the more specific match, so Jason's header rule wins even if you write it second.

#### `kubectl apply -k` adds, it doesn't remove
`kubectl apply -k apps/bookinfo/routing` creates or updates everything the kustomization lists. It does **not** delete objects that are in the cluster but no longer in the files. So when you stop using something (yesterday's VirtualService, say), delete it from the cluster by name too. Phase 7's GitOps tools can do this "pruning" for you.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Preview | Sending only chosen testers (here by header) to the new version |
| Blast radius | How many users a bad change can hurt; the canary's weight |
| Prune | Delete cluster objects that are no longer in git (`apply -k` doesn't) |

### Do
1. **Clean the slate.** Remove this week's mesh routing objects by name, keeping the DestinationRules and the ingress routes:
   ```bash
   cd ~/k8s-lab && git switch phase-05/week-18-traffic && git status
   kubectl delete virtualservice reviews ratings httpbin --ignore-not-found
   kubectl delete httproute reviews --ignore-not-found
   kubectl get virtualservice,httproute,destinationrule
   ```
   You should see no VirtualServices; the HTTPRoutes `bookinfo`, `bookinfo-redirect` and `bookinfo-https` (all ingress); and the four Bookinfo DestinationRules. `git status` should be clean; commit anything left over first.

2. **Make `apps/bookinfo/routing/` the single source of mesh routing.** Move yesterday's VirtualService to the examples, and write a kustomization that lists only what should be live:
   ```bash
   mkdir -p apps/bookinfo/routing/examples
   git mv apps/bookinfo/routing/reviews-vs.yaml apps/bookinfo/routing/examples/
   cat > apps/bookinfo/routing/kustomization.yaml <<'EOF'
   apiVersion: kustomize.config.k8s.io/v1beta1
   kind: Kustomization
   namespace: default
   resources:
     - destination-rule-all.yaml
     - reviews-canary.yaml
   EOF
   ls apps/bookinfo/routing
   ```
   You should see `destination-rule-all.yaml`, `examples/`, `kustomization.yaml` and `reviews-canary.yaml`. Kustomize ignores `examples/` because it isn't listed.

3. **Step (a): preview for Jason.** Rewrite `reviews-canary.yaml` as the annotated route from Learn, but with **no timeouts** yet, and rule 2 sending everything to `reviews-v1` (one backend, no weight needed). Commit, apply, measure:
   ```bash
   git add apps/bookinfo/routing && git commit -m "feat(canary a): preview reviews-v3 for jason"
   kubectl apply -k apps/bookinfo/routing
   drills/istio/split.sh 50
   drills/istio/split.sh 20 "end-user: jason"
   ```
   You should see roughly:
   ```text
        50 reviews-v1
        20 reviews-v3
   ```
   Everyone else on v1; Jason on v3. Also check the route status (`Accepted=True`, `ResolvedRefs=True`, as on Day 1). This is the commit you'd show a colleague: "please test as jason before we go further".

4. **Step (b): 10%, with a timeout.** Edit the file to match the annotated route exactly (weights 90/10, `timeouts.request: 2s` on both rules). Commit, apply, measure:
   ```bash
   git add apps/bookinfo/routing && git commit -m "feat(canary b): reviews-v3 at 10% with 2s timeout"
   kubectl apply -k apps/bookinfo/routing
   drills/istio/split.sh 100
   ```
   You should see roughly 90 `reviews-v1` and 10 `reviews-v3` (anything from about 4 to 16 is normal wobble).

5. **Step (c): 50%.** Change the weights to 50 and 50, then commit, apply, measure:
   ```bash
   git add apps/bookinfo/routing && git commit -m "feat(canary c): reviews-v3 at 50%"
   kubectl apply -k apps/bookinfo/routing
   drills/istio/split.sh 100
   ```
   Roughly 50/50.

6. **Simulate a bad release.** Pretend v3 has a bug that makes it slow. Inject a 3-second delay on every call to `ratings` (temporarily, **not** in git, so it can't be applied by accident later). `reviews-v1` never calls `ratings`, so only the v3 share is hurt:
   ```bash
   kubectl apply -f - <<'EOF'
   apiVersion: networking.istio.io/v1
   kind: VirtualService
   metadata:
     name: ratings
     namespace: default
   spec:
     hosts: [ratings]
     http:
       - fault:
           delay:
             percentage: {value: 100.0}
             fixedDelay: 3s
         route:
           - destination: {host: ratings, subset: v1}
   EOF
   kubectl exec deploy/curl -- sh -c 'for i in $(seq 20); do curl -s -o /dev/null -w "%{http_code} %{time_total}\n" http://reviews:9080/reviews/1; done' | sort | awk '{print $1}' | uniq -c
   ```
   You should see something like:
   ```text
        11 200
         9 504
   ```
   About half the requests (the v3 share) now fail with `504` after 2 seconds: your route timeout cut them off instead of letting them hang. Run the loop without `| awk ... | uniq -c` to see the times: the 504s all take about `2.0` seconds, the 200s a few milliseconds. The timeout kept the damage fast and bounded. Now the decision: **50% of users are hurting. Roll back.**

7. **Roll back the git way, and time it.** Note the time, revert step (c), apply, measure:
   ```bash
   date +%T
   git revert --no-edit HEAD
   kubectl apply -k apps/bookinfo/routing
   kubectl exec deploy/curl -- sh -c 'for i in $(seq 50); do curl -s -o /dev/null -w "%{http_code}\n" http://reviews:9080/reviews/1; done' | sort | uniq -c
   date +%T
   git log --oneline -5
   ```
   You should see the 504 share drop to roughly 10% (something like `45 200`, `5 504`): back to step (b)'s weights, so the blast radius is back to 10%. `git log` shows `Revert "feat(canary c): reviews-v3 at 50%"` on top. Write the two times in `notes/week-18.md`: decision to measured result is usually under a minute.

8. **Fix the "bug" and finish the canary.** Remove the delay (that's your pretend bug fix), confirm errors are gone, then promote again: 50%, then 100%, one commit each:
   ```bash
   kubectl delete virtualservice ratings
   drills/istio/split.sh 100                    # back at 90/10, no errors
   # edit weights to 50/50
   git add apps/bookinfo/routing && git commit -m "feat(canary c): reviews-v3 at 50% again after fix"
   kubectl apply -k apps/bookinfo/routing && drills/istio/split.sh 100
   # edit weights to 0/100
   git add apps/bookinfo/routing && git commit -m "feat(canary d): reviews-v3 at 100%"
   kubectl apply -k apps/bookinfo/routing && drills/istio/split.sh 100
   git log --oneline apps/bookinfo/routing
   ```
   You should end with `100 reviews-v3`, red stars on every page load, and a `git log` that reads like the story of the release, rollback included.

9. **Check the cluster matches git.** Compare what's live with what the files say:
   ```bash
   kubectl diff -k apps/bookinfo/routing && echo "cluster matches git"
   ```
   You should see `cluster matches git` (`kubectl diff` prints nothing and exits 0 when there's no difference). If it prints a diff, someone (you) changed the cluster by hand: apply again, or commit the change.

10. **Write the final summary** in `notes/routing-apis.md`: which API you'd use for what, and the features only one of them has. Then write `notes/week-18.md` (splits measured, the timeout story, the rollback time, anything that surprised you).

11. **Commit, push, open a pull request and merge:**
    ```bash
    git add . && git commit -m "notes: week 18 traffic management" && git push -u origin phase-05/week-18-traffic
    gh pr create --fill --base main && gh pr merge --merge
    git switch main && git pull
    ```
    You should see the PR URL printed by `gh pr create`, then the merge. Check that `main` now includes every canary step:
    ```bash
    git log --oneline -15
    ```

**Break/fix.** Step 6 and 7 above: the delay at stage (c) followed by `git revert` of that stage. Before you run step 7, predict: what share of requests fails after the revert, and how long does each failure take?

:::details Break/fix answer (try it first)
About 10%, because the revert puts the weights back to step (b)'s 90/10, and only the v3 share calls the slow `ratings`. Each failure still takes about 2 seconds, because the 2-second route timeout is still there (it was added in step (b), which you didn't revert). If the cluster still shows 50/50 after the revert, the apply step was skipped or applied the wrong folder. Apply again and measure again:
```bash
kubectl apply -k apps/bookinfo/routing
```
:::

### Check yourself
:::details Does `git log --oneline apps/bookinfo/routing` tell the story of the canary?
It should: preview, 10% with timeout, 50%, the revert, 50% again, 100%. If a step is missing, it was done by hand and not committed.
:::

:::details Name two things only Istio's API can do here, and one advantage of the Gateway API.
Only Istio's VirtualService can inject faults (delay and abort), and on this cluster only it can set retries (the HTTPRoute retry field isn't in the standard channel). The Gateway API is the portable Kubernetes standard that Istio recommends, and its rule precedence doesn't depend on the order you write the rules in.
:::

:::details Why did you delete objects by name in step 1 instead of relying on `kubectl apply -k`?
`apply -k` only creates and updates what the files list; it never deletes objects that aren't in the files any more. Old VirtualServices would stay live and fight the HTTPRoute.
:::

:::details Why put the injected delay outside git?
It's a temporary test, not part of the desired state. In git it could be applied by accident (by you or a GitOps tool) and slow down real traffic.
:::

Docs: shift itm igw

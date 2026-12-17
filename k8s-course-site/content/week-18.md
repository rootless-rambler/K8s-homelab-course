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

#### Two APIs for the same job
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

   Week 16's header route is also in `apps/bookinfo/base/`. Remove it from there so the base can't bring it back and fight today's route: delete `reviews-route.yaml`, remove its line from `apps/bookinfo/base/kustomization.yaml`, and check `kubectl kustomize apps/bookinfo/base | grep -c HTTPRoute` prints `1` (only the ingress route).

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
   With no route, the `reviews` Service spreads requests over all three versions. If it prints nothing, run one request by hand (`kubectl exec deploy/curl -- curl -s http://reviews:9080/reviews/1`) and read the error.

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
   No v2 at all, and roughly 10% v3. Commit this step: `git add apps drills && git commit -m "feat: reviews canary v3 at 10%"`.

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
   You should see `ResolvedRefs=False BackendNotFound`, and about half `200` and half `500`. The share sent to the missing backend **fails**; it isn't quietly moved to the healthy one. That's the Gateway API's rule, and it's why you check route status after every change. Restore the file with `git checkout apps/bookinfo/routing/reviews-canary.yaml` and re-apply.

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

   Copy the sample into your repo so it's not only in the download folder: `cp ~/istio-1.32.*/samples/bookinfo/networking/destination-rule-all.yaml apps/bookinfo/routing/`.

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
   You should see a route entry for `reviews.default.svc.cluster.local:9080`. This is the Envoy configuration istiod generated from your VirtualService. Add `-o json` to see the full rules if you're curious. If the command complains, your release may need the pod name instead: `istioctl proxy-config routes $(kubectl get pod -l gateway.networking.k8s.io/gateway-name=waypoint -o name)`.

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

### Learn (20 min)
- Fault injection makes the proxy delay or fail requests on purpose, so you can test how callers behave before a real outage does it for you. It's an Istio feature (`fault` in a VirtualService); the Gateway API has no fault injection.
- Timeouts belong on the caller's side of a call. A VirtualService has `timeout` per route; an HTTPRoute has `timeouts.request` per rule.
- Bookinfo has a known flaw built in for this lab: `reviews` calls `ratings` with a 10-second timeout, but `productpage` calls `reviews` with a much shorter one. Inject a 7-second delay on `ratings` and the whole reviews section fails, not just the stars.
- **How to learn this:**
  - **Anchor:** Timeouts bound the damage of a slow dependency; fault injection lets you rehearse that damage on purpose.
  - **Inspect or break:** Time requests with `curl -w '%{time_total}'` and watch the product page degrade with and without the timeout.
  - **Recall:** State which API injects delays and which only sets timeouts.
  - **Log and link:** Log timings in `notes/mistakes.md`. Day 4 adds retries, which can make a slow service worse.
- **Tutorial (optional):** [Fault Injection](https://istio.io/latest/docs/tasks/traffic-management/fault-injection/). Go to: Fixing the bug. Why: walks through the Bookinfo timeout mismatch that a delay fault exposes. About 15 min.

### Do
1. Inject a 7-second delay on `ratings` for Jason only:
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
       - match:
           - headers:
               end-user:
                 exact: jason
         fault:
           delay:
             percentage: {value: 100.0}
             fixedDelay: 7s
         route:
           - destination: {host: ratings, subset: v1}
       - route:
           - destination: {host: ratings, subset: v1}
   EOF
   ```
2. As Jason in the browser, load the product page and time it. The reviews section shows an error. Explain why in `notes/week-18.md` using the two timeouts above.
3. Replace the delay with an abort: `fault.abort` with `httpStatus: 500` for 50% of Jason's requests. Watch the ratings appear and disappear.
4. Add a 1-second `timeout` to the `reviews` route in your `reviews-vs.yaml`, then make `ratings` delay 2 seconds for everyone. Confirm that `reviews` calls now fail after 1 second instead of hanging: `kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code} %{time_total}\n' http://reviews:9080/reviews/1`.
5. Do the timeout with the Gateway API instead: delete `reviews-vs`, apply an HTTPRoute for `reviews` with `timeouts: {request: 1s}` on its rule, and repeat the measurement. Note in `notes/routing-apis.md` that the delay itself still needs a VirtualService (no fault injection in the Gateway API).
6. Clean up the faults (`kubectl delete vs ratings`) and commit the manifests you wrote: `git add . && git commit -m "feat: fault injection and timeouts"`.

**Break/fix.** Step 1 above: a 7-second delay on `ratings` for Jason. Predict what the page shows with and without a 1-second timeout.

:::details Break/fix answer (try it first)
Without a timeout the reviews panel waits and then shows ratings late. With a shorter timeout on `reviews`, `productpage` shows `Sorry, product reviews are currently unavailable`, so a timeout turns slowness into a fast, visible failure. Retries can hide this or make it worse.
:::

### Check yourself
- Why did a 7-second delay on `ratings` break the reviews section, not just the stars?
- On which side of a call does a timeout belong?
- Which API can inject faults, and which can't?

Docs: fault timeouts gwhttp

## Day 4: Retries and circuit breaking
Goal: Configure retries, then trip a circuit breaker under load and watch it protect a service.

### Learn (25 min)
- Retries resend failed requests (`retries.attempts`, `perTryTimeout`, `retryOn` in a VirtualService). They hide brief failures but multiply load during real outages, so keep attempts low and set a per-try timeout.
- Circuit breaking in Istio is two DestinationRule settings. `connectionPool` limits concurrent connections and pending requests; excess requests fail fast with 503 instead of queueing. `outlierDetection` ejects an endpoint after consecutive errors for a period, so traffic goes to healthy ones.
- The Gateway API's retry field is in its experimental channel at the time of writing, and the standard install from week 16 may not include it. Check your CRDs; if it's missing, retries stay in a VirtualService.
- DestinationRule traffic policies apply whichever API does the routing, because they describe the destination, not the route.
- **How to learn this:**
  - **Anchor:** Retries mask transient errors; circuit breaking sheds load before a failing service collapses. Both multiply traffic if misused.
  - **Inspect or break:** fortio output, waypoint stats for `upstream_rq_pending_overflow`, and the response flags in the access log.
  - **Recall:** Explain how retries and a short timeout combine into extra load.
  - **Log and link:** Log the settings that tripped the breaker in `notes/mistakes.md`. Day 5 moves to the edge of the mesh.
- **Tutorial (optional):** [Circuit Breaking](https://istio.io/latest/docs/tasks/traffic-management/circuit-breaking/). Go to: Tripping the circuit breaker. Why: shows the expected load-test output as the breaker opens, so you know what a correct trip looks like. About 15 min.

### Do
1. Deploy `httpbin` and the `fortio` load generator from the Istio samples:
   ```bash
   cd ~/istio-1.32.*
   kubectl apply -f samples/httpbin/httpbin.yaml
   kubectl apply -f samples/httpbin/sample-client/fortio-deploy.yaml
   kubectl wait pod -l app=fortio --for=condition=Ready --timeout=120s
   FORTIO=$(kubectl get pod -l app=fortio -o jsonpath='{.items[0].metadata.name}')
   kubectl exec $FORTIO -c fortio -- /usr/bin/fortio curl -quiet http://httpbin:8000/get | head -5
   ```
2. Write `httpbin-dr.yaml`: a DestinationRule for `httpbin` with `connectionPool.tcp.maxConnections: 1`, `http.http1MaxPendingRequests: 1`, `http.maxRequestsPerConnection: 1`, and outlier detection (`consecutive5xxErrors: 1`, `interval: 1s`, `baseEjectionTime: 3m`, `maxEjectionPercent: 100`). Apply it.
3. Trip the breaker with three concurrent connections, then compare with one:
   ```bash
   kubectl exec $FORTIO -c fortio -- /usr/bin/fortio load -c 3 -qps 0 -n 30 -loglevel Warning http://httpbin:8000/get | grep 'Code '
   kubectl exec $FORTIO -c fortio -- /usr/bin/fortio load -c 1 -qps 0 -n 30 -loglevel Warning http://httpbin:8000/get | grep 'Code '
   ```
   With three connections, a share of requests get 503 straight away: the pool limit at work.
4. Add retries for `httpbin` in a VirtualService (`attempts: 3`, `perTryTimeout: 2s`, `retryOn: 5xx,connect-failure`) and call `http://httpbin:8000/status/503` once from `curl`. Find the retries in the waypoint log (several upstream attempts for one request).
5. Check whether your Gateway API CRDs include the retry field: `kubectl explain httproute.spec.rules --api-version=gateway.networking.k8s.io/v1 | grep -i retry`. Record the answer in `notes/routing-apis.md`.
6. Break it on purpose: set `maxEjectionPercent: 100` with `consecutive5xxErrors: 1`, scale `httpbin` to one replica, and send a few `/status/500` requests. The only endpoint is ejected for three minutes and every request fails. Note the danger of aggressive outlier settings with few replicas, then delete the DestinationRule.
7. Commit: `git add . && git commit -m "feat: retries and circuit breaking for httpbin"`.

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
- What's the difference between connection pool limits and outlier detection?
- Why can retries make an outage worse?
- Which object holds circuit breaker settings, whichever routing API you use?

Docs: cb drref retries

## Day 5: Ingress routing and TLS at the gateway
Goal: Route north-south traffic at the ingress Gateway: HTTPS termination, an HTTP-to-HTTPS redirect, and a header added on the way in.

### Learn (20 min)
- Ingress routing uses HTTPRoutes attached to a Gateway (`parentRefs` names the Gateway), while mesh routing attaches to a Service. Same object type, different parent.
- A Gateway listener with `protocol: HTTPS` and `tls.mode: Terminate` takes a `certificateRefs` entry naming a TLS Secret in the Gateway's namespace. cert-manager, installed in week 11, can create that Secret.
- HTTPRoute filters change requests without a VirtualService: `RequestRedirect` (for example to HTTPS), `RequestHeaderModifier`, `URLRewrite` and `RequestMirror`.
- Istio's older ingress API (`networking.istio.io/v1` `Gateway` plus a VirtualService with `gateways:`) still exists; the Istio docs recommend the Gateway API for new work.
- **How to learn this:**
  - **Anchor:** The ingress Gateway terminates TLS and sets headers; the mesh handles everything after it.
  - **Inspect or break:** `curl -v` for the certificate and redirect, `kubectl get gateway,httproute`, and the Secret referenced by the listener.
  - **Recall:** Say where TLS ends and mTLS begins on the request path.
  - **Log and link:** Log certificate or Secret mistakes in `notes/mistakes.md`. Day 6 ties the week together from git.
- **Tutorial (optional):** [HTTP path redirects and rewrites](https://gateway-api.sigs.k8s.io/guides/user-guides/http-redirect-rewrite/). Go to: HTTP-to-HTTPS redirects. Why: gives the Gateway API authors' own redirect filter example and status codes. About 10 min.

### Do
1. Get a certificate for `bookinfo.lab.test` from cert-manager's self-signed ClusterIssuer:
   ```bash
   kubectl apply -f - <<'EOF'
   apiVersion: cert-manager.io/v1
   kind: Certificate
   metadata:
     name: bookinfo
     namespace: default
   spec:
     secretName: bookinfo-tls
     dnsNames: ["bookinfo.lab.test"]
     issuerRef: {name: selfsigned, kind: ClusterIssuer}
   EOF
   kubectl get certificate bookinfo
   ```
2. Edit `bookinfo-gateway` to add an HTTPS listener on 443 for `bookinfo.lab.test` that terminates with `bookinfo-tls`, and set the HTTP listener's hostname to the same name.
3. Split the `bookinfo` HTTPRoute in two: one attached to the HTTP listener (`sectionName: http`) that only redirects to HTTPS, and one attached to the HTTPS listener that routes as before and adds a request header `x-entry: lab-gateway`.
4. Test from the host:
   ```bash
   GWIP=$(kubectl get svc bookinfo-gateway-istio -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
   curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' -H 'Host: bookinfo.lab.test' http://$GWIP/productpage
   curl -sk --resolve bookinfo.lab.test:443:$GWIP https://bookinfo.lab.test/productpage | grep -o '<title>.*</title>'
   ```
5. Break it on purpose: point `certificateRefs` at a Secret that doesn't exist. Read the Gateway's listener status (`ResolvedRefs`) and `istioctl analyze`. Fix it.
6. Finish `notes/routing-apis.md` with ingress: listener TLS, redirects and header filters in the Gateway API versus the Istio Gateway plus VirtualService.
7. Commit the Gateway, routes and Certificate under `apps/bookinfo/`: `git add . && git commit -m "feat: https ingress with redirect and header filter"`.

:::details Stuck? Reference solution (write yours first)
```yaml bookinfo-gateway.yaml
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: bookinfo-gateway
  namespace: default
spec:
  gatewayClassName: istio
  listeners:
    - name: http
      protocol: HTTP
      port: 80
      hostname: bookinfo.lab.test
      allowedRoutes: {namespaces: {from: Same}}
    - name: https
      protocol: HTTPS
      port: 443
      hostname: bookinfo.lab.test
      tls:
        mode: Terminate
        certificateRefs:
          - name: bookinfo-tls
      allowedRoutes: {namespaces: {from: Same}}
```
```yaml bookinfo-routes.yaml
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: bookinfo-redirect
  namespace: default
spec:
  parentRefs:
    - name: bookinfo-gateway
      sectionName: http
  rules:
    - filters:
        - type: RequestRedirect
          requestRedirect:
            scheme: https
            statusCode: 301
---
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata:
  name: bookinfo
  namespace: default
spec:
  parentRefs:
    - name: bookinfo-gateway
      sectionName: https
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
```
:::

### Check yourself
- What decides whether an HTTPRoute configures ingress or mesh traffic?
- Where must the TLS Secret live for a Gateway listener to use it?
- Which HTTPRoute filter replaces a VirtualService redirect?

Docs: igw gwhttp gwtls

## Day 6 (weekend): A canary from git, end to end
Goal: Ship a new version of a service as a canary driven entirely by commits, with a header-based preview, a timeout, and a rollback. Allow about 3 hours.

### Learn (10 min)
- The Istio gate includes "canary a new version with weighted routing", all from manifests in git. A canary driven by commits gives you a record of every step and a rollback that's just `git revert`.
- Pick one API for the canary and stick with it; the Gateway API is the direction Istio recommends for new work.
- **How to learn this:**
  - **Anchor:** A canary driven only by commits: each step is a PR, rollback is `git revert`.
  - **Inspect or break:** Your measuring script after each commit, and `kubectl get httproute` to confirm the cluster matches git.
  - **Recall:** Describe the four canary steps and the rollback without notes.
  - **Log and link:** Log any manual patch you needed in `notes/mistakes.md`. Week 19 repeats it all with sidecars.

### Do
1. Delete this week's mesh VirtualServices and HTTPRoutes by name (keep the ingress routes and DestinationRules), and make `apps/bookinfo/routing/` the single source of mesh routing, with a `kustomization.yaml`.
2. Write the canary in four commits: (a) preview: `end-user: jason` goes to `reviews-v3`, everyone else to `v1`; (b) 10% of everyone to `v3` with a 2-second request timeout; (c) 50%; (d) 100%. Apply with `kubectl apply -k` after each commit and measure with `drills/istio/split.sh`.
3. At step (c), inject a 3-second delay on `ratings` (temporarily, outside git) and watch the timeout protect `productpage`. Then decide to roll back: `git revert` step (c), apply, measure.
4. Finish the canary properly, then fill in `notes/routing-apis.md` with a final summary: which API you'd use for what, and the features only one of them has.
5. Write `notes/week-18.md`, commit, push, open a pull request with what you learned, and merge it:
   ```bash
   git add . && git commit -m "notes: week 18 traffic management" && git push -u origin phase-05/week-18-traffic
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

**Break/fix.** Step 3 above: the delay at stage (c) followed by `git revert` of that stage.

:::details Break/fix answer (try it first)
The timeout protects productpage, so latency stays bounded while the delay is on. Reverting the stage commit and re-applying returns the weights, and measuring confirms the split. If the cluster still shows the old split, the apply step skipped a file.
:::

### Check yourself
- Does `git log --oneline apps/bookinfo/routing` tell the story of the canary?
- Name two things only Istio's API can do and one thing only the Gateway API does here.
- How long did the rollback take from decision to measured result?

Docs: shift itm igw

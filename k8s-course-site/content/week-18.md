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
In ambient mode, L7 routing happens in the waypoint you created in week 16, so every lab this week assumes `default` is enrolled in ambient and uses the `waypoint`. Istio's own routing objects use `networking.istio.io/v1`; the Gateway API uses `gateway.networking.k8s.io/v1`.

### Rule for the week
- Never attach both a VirtualService and an HTTPRoute to the same service at once: the result is hard to predict. Delete one before you apply the other, and run `istioctl analyze` after every change.
- Record each difference you find in `notes/routing-apis.md`, as a two-column table.

## Day 1: A canary with HTTPRoute weights
Goal: Move traffic from `reviews-v1` to `reviews-v3` in steps with HTTPRoute weights, measuring the split at each step.

### Learn (20 min)
- A canary release sends a small share of real traffic to a new version, watches it, and increases the share only while it behaves. Because the mesh does the splitting, the number of pods per version doesn't matter.
- In the Gateway API, an HTTPRoute whose `parentRefs` is a Service (rather than a Gateway) configures mesh traffic to that Service. This is called GAMMA. Weights on `backendRefs` split traffic; backends are Services, so each version needs its own Service (`bookinfo-versions.yaml` created `reviews-v1`, `reviews-v2`, `reviews-v3`).
- Weights are relative, not percentages: 9 and 1 is the same as 90 and 10.
- The route only takes effect where L7 processing happens, which in ambient mode is the waypoint.
- **How to learn this:**
  - **Anchor:** A weighted HTTPRoute `backendRefs` list is the Gateway API canary; ambient needs the route attached to a waypoint for east-west traffic.
  - **Inspect or break:** Count responses per version with a loop at each weight, and read `kubectl get httproute -o yaml` status.
  - **Recall:** Say what the weights mean when they do not sum to 100.
  - **Log and link:** Log your measured split versus the configured one in `notes/mistakes.md`. Day 2 redoes this with Istio's own API.
- **Tutorial (optional):** [Manage traffic](https://istio.io/latest/docs/ambient/getting-started/manage-traffic/). Go to: Split traffic between services. Why: shows the project's own weighted HTTPRoute split on Bookinfo, to compare with yours. About 10 min.

### Do
1. Start the branch and confirm the waypoint is in place:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-05/week-18-traffic
   mkdir -p apps/bookinfo/routing
   istioctl waypoint list -n default
   kubectl get svc | grep reviews
   kubectl delete httproute reviews --ignore-not-found      # week 16's header route
   kubectl delete authorizationpolicy,requestauthentication --all -n default
   ```
   Week 17's allow-list would block this week's test clients (`curl` calling `reviews` directly, `fortio`). The policies are in git, and you'll re-apply them for the phase gate in week 21. Strict mTLS stays.
2. Write a measuring script: it calls `reviews` 100 times from the `curl` pod and counts which version answered:
   ```bash drills/istio/split.sh
   #!/bin/bash
   kubectl exec deploy/curl -- sh -c 'for i in $(seq 100); do curl -s http://reviews:9080/reviews/1; echo; done' | \
     grep -o 'reviews-v[0-9]' | sort | uniq -c
   ```
3. Write `reviews-canary.yaml`: an HTTPRoute on the `reviews` Service with weights 90 for `reviews-v1` and 10 for `reviews-v3`. Apply it and measure:
   ```bash
   kubectl apply -f apps/bookinfo/routing/reviews-canary.yaml
   chmod +x drills/istio/split.sh && drills/istio/split.sh
   ```
4. Promote in steps: 50/50, then 0/100. After each, run the measurement and commit the new weights, so the history shows the rollout:
   ```bash
   git add apps/bookinfo/routing && git commit -m "feat: reviews canary v3 at 50%"
   ```
5. Break it on purpose: put the weights on a `backendRef` named `reviews-v4`. Read `kubectl get httproute reviews -o yaml` status (`ResolvedRefs` false) and see what happens to that share of traffic (it fails rather than going elsewhere).
6. Roll back the way you will in phase 7: `git revert` the last weight change, re-apply, measure. Commit the revert.

:::details Stuck? Reference solution (write yours first)
```yaml apps/bookinfo/routing/reviews-canary.yaml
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
        - name: reviews-v1
          port: 9080
          weight: 90
        - name: reviews-v3
          port: 9080
          weight: 10
```
:::

### Check yourself
- Why does each version need its own Service for HTTPRoute weights?
- What happens to the share of traffic sent to a backend that doesn't exist?
- Where is the split actually performed in ambient mode?

Docs: shift gwhttp gamma

## Day 2: The same with VirtualService and DestinationRule
Goal: Redo the canary and header routing with Istio's own API, and record what's different.

### Learn (25 min)
- A `DestinationRule` defines subsets of a service by pod labels (`version: v1`) and traffic policies for it (load balancing, connection pools, outlier detection, TLS). A `VirtualService` defines routing rules for a host: matches, weighted destinations by subset, timeouts, retries, fault injection, rewrites and mirroring.
- Subsets select pods by label behind one Service, so Istio's API needs no per-version Services. The Gateway API instead routes to Services, so you create one per version.
- VirtualService rules are evaluated in order and the first match wins. Put specific matches (headers) before the catch-all.
- In ambient mode, VirtualServices are applied by the waypoint. Check the Istio docs for your release on how complete VirtualService support is in ambient compared with the Gateway API, and note it.
- **How to learn this:**
  - **Anchor:** VirtualService plus DestinationRule says the same thing as HTTPRoute, but subsets live in the DestinationRule.
  - **Inspect or break:** `istioctl analyze`, `istioctl proxy-config routes` against the waypoint, and a route naming a subset that does not exist.
  - **Recall:** Map each HTTPRoute field to its VirtualService twin without notes.
  - **Log and link:** Log differences between the two APIs in `notes/routing-apis.md`. Day 3 adds failure behaviour.
- **Tutorial (optional):** [Request Routing](https://istio.io/latest/docs/tasks/traffic-management/request-routing/). Go to: Route based on user identity. Why: gives the official VirtualService and DestinationRule subsets example with a header match. About 15 min.

### Do
1. Remove the HTTPRoute and apply DestinationRules with subsets for all Bookinfo services:
   ```bash
   kubectl delete httproute reviews
   cd ~/istio-1.32.*
   kubectl apply -f samples/bookinfo/networking/destination-rule-all.yaml
   kubectl get destinationrules
   ```
2. Write `reviews-vs.yaml`: a VirtualService for host `reviews` that sends `end-user: jason` to subset `v2` and splits everything else 90/10 between `v1` and `v3`. Apply it and test both paths:
   ```bash
   cd ~/k8s-lab
   kubectl apply -f apps/bookinfo/routing/reviews-vs.yaml
   drills/istio/split.sh
   kubectl exec deploy/curl -- sh -c 'for i in $(seq 20); do curl -s -H "end-user: jason" http://reviews:9080/reviews/1; echo; done' | grep -o 'reviews-v[0-9]' | sort | uniq -c
   istioctl analyze -n default
   ```
3. Log in as `jason` in the Bookinfo web page (any password) through the gateway and see black stars every time: `productpage` adds the `end-user` header for you.
4. Break it on purpose: swap the order of the two `http` rules, so the catch-all is first. Jason now gets the split like everyone else. Put it back.
5. Fill in the first rows of `notes/routing-apis.md`: how each API names versions (subsets vs Services), where weights live, how header matches are written, and the rule order behaviour.
6. Commit: `git add . && git commit -m "feat: reviews routing with VirtualService and DestinationRule"`.

:::details Stuck? Reference solution (write yours first)
```yaml apps/bookinfo/routing/reviews-vs.yaml
apiVersion: networking.istio.io/v1
kind: VirtualService
metadata:
  name: reviews
  namespace: default
spec:
  hosts:
    - reviews
  http:
    - match:
        - headers:
            end-user:
              exact: jason
      route:
        - destination:
            host: reviews
            subset: v2
    - route:
        - destination:
            host: reviews
            subset: v1
          weight: 90
        - destination:
            host: reviews
            subset: v3
          weight: 10
```
:::

### Check yourself
- How does a DestinationRule subset choose pods?
- Why did swapping the rules change Jason's results?
- What does the Gateway API need that subsets avoid?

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

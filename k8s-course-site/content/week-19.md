---
week: 19
phase: 5
title: Sidecar mode and migration
short: Sidecar mode and migration
cluster: lab-kubeadm
branch: phase-05/week-19-sidecar
summary: Repeat the week 16 to 18 labs with sidecar injection enabled. Then move a workload from sidecar to ambient and note what changes.
lede: You run a second copy of Bookinfo with an Envoy sidecar in every pod, repeat the install, security and routing labs in sidecar mode, measure what the sidecars cost, and then migrate that namespace to ambient one step at a time, writing down every change.
links: side ambmig arch
---
The ambient profile you installed in week 16 also includes the sidecar injector in `istiod`, so both data plane modes can run in the same mesh at once. This week the sidecar copy of Bookinfo lives in namespace `bookinfo-sc`; the ambient copy in `default` stays as it is.

### What you'll have by Sunday
- Bookinfo in `bookinfo-sc` with sidecars, its own Gateway, and the week 17 and 18 policies and routes rewritten for sidecar mode.
- `notes/sidecar-vs-ambient.md`: a table of measured differences (memory, restarts, where policy runs, what each API supports).
- The same namespace migrated to ambient, with the migration steps in `notes/week-19.md`.

## Day 1: Sidecar injection
Goal: Deploy Bookinfo with sidecars, see how injection works, and break it by deploying in the wrong order.

### Learn (25 min)
- In sidecar mode every pod gets an extra container, `istio-proxy`, running Envoy. All inbound and outbound traffic of the pod is redirected through it, so each pod enforces mTLS, policy and routing itself. No waypoint or ztunnel is involved.
- Injection is done by a mutating admission webhook in `istiod`. When a pod is created in a namespace labelled `istio-injection=enabled` (or `istio.io/rev=<revision>`), the API server sends the pod spec to the webhook, which adds the proxy container. Pods that already exist are not changed: you must restart them.
- A pod label `sidecar.istio.io/inject: "false"` opts a single pod out. The namespace label and the pod label are both checked.
- Traffic redirection inside the pod is set up either by an `istio-init` init container (which needs extra privileges) or, when Istio CNI is installed, by the CNI node agent. Your ambient install has Istio CNI, so look at which one your pods use rather than assuming.
- Recent Istio releases can inject the proxy as a Kubernetes native sidecar (an init container with `restartPolicy: Always`), which fixes start-up and Job completion ordering. Check your pod spec to see which form you get.
- **How to learn this:**
  - **Anchor:** A sidecar is injected by a mutating webhook at pod creation, so pods created before the label stay unmeshed.
  - **Inspect or break:** `kubectl get pod -o jsonpath='{.spec.containers[*].name}'`, `istioctl proxy-status`, and a deploy that happens before you label the namespace.
  - **Recall:** Say why labelling a namespace does nothing to running pods.
  - **Log and link:** Log the ordering mistake in `notes/mistakes.md`. Day 2 re-runs the security labs.
- **Tutorial (optional):** [Installing the Sidecar](https://istio.io/latest/docs/setup/additional-setup/sidecar-injection/). Go to: Automatic sidecar injection. Why: is the official explanation of when injection happens and the ways to control it. About 10 min.

### Do
1. Start the branch and create the namespace with the injection label:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-05/week-19-sidecar
   kubectl create namespace bookinfo-sc
   kubectl label namespace bookinfo-sc istio-injection=enabled
   kubectl get mutatingwebhookconfigurations
   ```
2. Deploy Bookinfo, the version Services, a client and a Gateway into it:
   ```bash
   cd ~/istio-1.32.*
   kubectl -n bookinfo-sc apply -f samples/bookinfo/platform/kube/bookinfo.yaml
   kubectl -n bookinfo-sc apply -f samples/bookinfo/platform/kube/bookinfo-versions.yaml
   kubectl -n bookinfo-sc apply -f samples/curl/curl.yaml
   kubectl -n bookinfo-sc apply -f samples/bookinfo/gateway-api/bookinfo-gateway.yaml
   kubectl -n bookinfo-sc get pods          # READY shows 2/2
   kubectl -n bookinfo-sc get gateway       # a second MetalLB address
   ```
3. Look at what the webhook added: list the containers and init containers of one pod, and find the `istio-proxy` image and its resource requests.
   ```bash
   P=$(kubectl -n bookinfo-sc get pod -l app=ratings -o name)
   kubectl -n bookinfo-sc get $P -o jsonpath='{.spec.initContainers[*].name}{"\n"}{.spec.containers[*].name}{"\n"}'
   kubectl -n bookinfo-sc get $P -o yaml | grep -A6 'name: istio-proxy' | head -20
   istioctl proxy-status
   ```
4. Open the product page through the new Gateway's address and confirm it works: `curl -s http://<address>/productpage | grep -o '<title>.*</title>'`.
5. Break it on purpose: create namespace `sc-late`, deploy `samples/httpbin/httpbin.yaml` into it, and only then add the injection label. The pod stays `1/1`. Fix it with `kubectl -n sc-late rollout restart deploy/httpbin` and see `2/2`. Then delete `sc-late`.
6. Opt one pod out: patch the `curl` Deployment's pod template with the label `sidecar.istio.io/inject: "false"`, watch it come back as `1/1`, then remove the label again.
7. Save the manifests you used into `apps/bookinfo-sc/` with a `kustomization.yaml` that sets `namespace: bookinfo-sc`, and commit: `git add . && git commit -m "feat: bookinfo with sidecars"`.

:::details Stuck? Reference solution (write yours first)
```yaml apps/bookinfo-sc/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: bookinfo-sc
resources:
  - namespace.yaml
  - bookinfo.yaml            # copied from samples/bookinfo/platform/kube/
  - bookinfo-versions.yaml
  - curl.yaml                # copied from samples/curl/
  - bookinfo-gateway.yaml    # copied from samples/bookinfo/gateway-api/
```
```yaml apps/bookinfo-sc/namespace.yaml
apiVersion: v1
kind: Namespace
metadata:
  name: bookinfo-sc
  labels:
    istio-injection: enabled
```
:::

### Check yourself
- Why does adding the injection label to a namespace not change pods that are already running?
- What sets up traffic redirection in your sidecar pods, `istio-init` or Istio CNI, and how did you tell?
- What does `istioctl proxy-status` list in sidecar mode that it doesn't list for ambient pods?

Docs: side arch istiocni

## Day 2: Security with sidecars
Goal: Repeat the week 17 mTLS and authorisation labs in sidecar mode, and find out where each policy is enforced now.

### Learn (25 min)
- In sidecar mode each sidecar holds its workload's certificate and does the mTLS handshake itself. The mesh-wide `STRICT` PeerAuthentication from week 17 already applies to `bookinfo-sc`, because policies in the root namespace `istio-system` cover the whole mesh.
- An AuthorizationPolicy with a `selector` is enforced by the sidecar of each selected pod, including L7 rules on paths and methods. There's no waypoint, because every pod already has an L7 proxy.
- In ambient mode you attached L7 policies to the waypoint with `targetRefs`. A selector-based L7 policy on an ambient pod has nothing to run it, which is one of the things a migration has to change.
- `istioctl proxy-config secret` shows the certificate a sidecar is using, with its SPIFFE identity.
- **How to learn this:**
  - **Anchor:** In sidecar mode every policy is enforced in the destination pod's Envoy, not in ztunnel or a waypoint.
  - **Inspect or break:** `istioctl proxy-config listeners`, sidecar access logs, and a selector-based AuthorizationPolicy.
  - **Recall:** Name where L4 and L7 policy run in each mode.
  - **Log and link:** Log the differences in `notes/sidecar-vs-ambient.md`. Day 3 does the same for routing.
- **Tutorial (optional):** [Mutual TLS Migration](https://istio.io/latest/docs/tasks/security/authentication/mtls-migration/). Go to: Lock down to mutual TLS by namespace. Why: gives the sidecar-mode steps from permissive to strict, the counterpart of week 17. About 15 min.

### Do
1. Show the workload certificate and identity of the `reviews-v1` sidecar:
   ```bash
   istioctl proxy-config secret deploy/reviews-v1 -n bookinfo-sc
   istioctl proxy-config secret deploy/reviews-v1 -n bookinfo-sc -o json | \
     jq -r '.dynamicActiveSecrets[0].secret.tlsCertificate.certificateChain.inlineBytes' | \
     base64 -d | openssl x509 -noout -subject -ext subjectAltName -dates
   ```
2. Prove plaintext is refused: call `ratings.bookinfo-sc` from the `outside` namespace (no sidecar, not enrolled). It fails at connection level. Then add a namespace PeerAuthentication in `bookinfo-sc` with mode `PERMISSIVE`, repeat, and see it succeed. Delete that policy again.
3. Write `apps/bookinfo-sc/authz.yaml`: a namespace default deny (`spec: {}`), plus allow rules that let the ingress Gateway reach `productpage`, let `productpage` call `details` and `reviews` with GET only, and let `reviews` call `ratings` with GET only. Use `selector`, not `targetRefs`.
4. Adapt week 17's `drills/istio/matrix.sh` (copy it to `matrix-sc.sh` with the namespace changed) and run it: every allowed path 200, every other path 403 (L7 denial) or a connection failure.
5. Break it on purpose: change the `ratings` policy's principal to `cluster.local/ns/bookinfo-sc/sa/bookinfo-reviewz`. Product pages show "Ratings service is currently unavailable". Read the denial in the `ratings` sidecar log after turning on access logs with the Telemetry resource below, then fix the typo.
6. Commit: `git add . && git commit -m "feat: sidecar mode authorisation for bookinfo-sc"`.

```yaml Mesh-wide access logs (apply once)
apiVersion: telemetry.istio.io/v1
kind: Telemetry
metadata:
  name: mesh-default
  namespace: istio-system
spec:
  accessLogging:
    - providers:
        - name: envoy
```

:::details Stuck? Reference solution (write yours first)
```yaml apps/bookinfo-sc/authz.yaml
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: allow-nothing
  namespace: bookinfo-sc
spec: {}
---
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: productpage
  namespace: bookinfo-sc
spec:
  selector:
    matchLabels: {app: productpage}
  action: ALLOW
  rules:
    - from:
        - source:
            principals: ["cluster.local/ns/bookinfo-sc/sa/bookinfo-gateway-istio"]
---
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: details-reviews
  namespace: bookinfo-sc
spec:
  selector:
    matchExpressions:
      - {key: app, operator: In, values: [details, reviews]}
  action: ALLOW
  rules:
    - from:
        - source:
            principals: ["cluster.local/ns/bookinfo-sc/sa/bookinfo-productpage"]
      to:
        - operation:
            methods: ["GET"]
---
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: ratings
  namespace: bookinfo-sc
spec:
  selector:
    matchLabels: {app: ratings}
  action: ALLOW
  rules:
    - from:
        - source:
            principals: ["cluster.local/ns/bookinfo-sc/sa/bookinfo-reviews"]
      to:
        - operation:
            methods: ["GET"]
```
The gateway's ServiceAccount name comes from the Gateway name plus `-istio`. Check yours with `kubectl -n bookinfo-sc get sa`.
:::

### Check yourself
- Which component enforces an L7 AuthorizationPolicy in sidecar mode, and which in ambient mode?
- Why did the `outside` client fail even before you wrote any policy in `bookinfo-sc`?
- What does a namespace `PERMISSIVE` policy override, and why is that worth knowing for migrations?

Docs: isec authz mtls

## Day 3: Traffic management with sidecars
Goal: Repeat the week 18 canary, header routing, timeout and fault labs in sidecar mode, and see where the routing decision is made.

### Learn (20 min)
- In sidecar mode, routing is applied by the client's sidecar: when `productpage` calls `reviews`, the `productpage` sidecar picks the version. In ambient mode the `reviews` waypoint does it. This changes who must be in the mesh for a route to take effect.
- Both APIs work in sidecar mode: VirtualService with DestinationRule subsets, and HTTPRoute with a Service `parentRef`. The rule from last week still applies: one API per service.
- `istioctl proxy-config routes` and `clusters` show the configuration the client sidecar has received, which is the fastest way to see if a route is in effect.
- **How to learn this:**
  - **Anchor:** The routing decision is made in the client's sidecar, not at a waypoint, so source-side config matters.
  - **Inspect or break:** `istioctl proxy-config routes` from the productpage sidecar and the response flag from a missing subset.
  - **Recall:** Explain who makes the routing decision in each mode.
  - **Log and link:** Log the subset error in `notes/mistakes.md`. Day 4 measures what this costs.
- **Tutorial (optional):** [Traffic Shifting](https://istio.io/latest/docs/tasks/traffic-management/traffic-shifting/). Go to: Apply weight-based routing. Why: gives the official sidecar-mode weighted VirtualService to compare with your week 18 canary. About 10 min.

### Do
1. Remove Day 2's authorisation policies for the routing labs (they're in git and come back on Day 5), then apply the DestinationRules and week 18's VirtualService to the sidecar namespace:
   ```bash
   kubectl -n bookinfo-sc delete authorizationpolicy --all
   cd ~/istio-1.32.*
   kubectl -n bookinfo-sc apply -f samples/bookinfo/networking/destination-rule-all.yaml
   cd ~/k8s-lab
   sed 's/namespace: default/namespace: bookinfo-sc/' apps/bookinfo/routing/reviews-vs.yaml | kubectl apply -f -
   ```
   If your week 18 file has no `namespace:` line, use `kubectl -n bookinfo-sc apply -f` instead.
2. Measure the split from the client, then look at the route in the `productpage` sidecar:
   ```bash
   kubectl -n bookinfo-sc exec deploy/curl -- sh -c 'for i in $(seq 100); do curl -s http://reviews:9080/reviews/1; echo; done' | grep -o 'reviews-v[0-9]' | sort | uniq -c
   istioctl proxy-config routes deploy/productpage-v1 -n bookinfo-sc --name 9080 -o json | grep -A3 weightedClusters
   istioctl proxy-config clusters deploy/productpage-v1 -n bookinfo-sc | grep reviews
   ```
3. Swap to the Gateway API: delete the VirtualService, apply week 18's HTTPRoute canary with the namespace changed, and measure again. Look at the routes from the `productpage` sidecar once more and compare.
4. Add a 2-second delay on `ratings` for all traffic with a VirtualService fault, and a 1-second timeout on `reviews` with an HTTPRoute `timeouts.request` (two different services, so no clash). Watch the product page show the reviews error after one second.
5. Break it on purpose: route `reviews` to a subset `v4` that no DestinationRule defines. Run `istioctl analyze -n bookinfo-sc` and read its message, then read the response flag in the `productpage` sidecar's access log (`kubectl -n bookinfo-sc logs deploy/productpage-v1 -c istio-proxy --tail 5`). Fix it.
6. Save the sidecar routing to `apps/bookinfo-sc/routing/`, remove the fault, and commit: `git commit -am "feat: sidecar mode routing for bookinfo-sc"` (add new files first).

**Break/fix.** Step 5 above: route reviews to a subset `v4` that no DestinationRule defines.

:::details Break/fix answer (try it first)
`istioctl analyze` reports a missing subset and the productpage sidecar log shows response flag `NR` (no route) or a 503. Add the subset, or point the route at a defined one.
:::

### Check yourself
- In sidecar mode, does a route on `reviews` apply to calls from a pod outside the mesh? Why?
- Which `istioctl proxy-config` subcommand shows the weights the client will use?
- What did `istioctl analyze` say about the undefined subset?

Docs: itm proxycmd analyze

## Day 4: Measure the difference
Goal: Put numbers on what sidecars cost compared with ambient, and write the comparison table.

### Learn (20 min)
- A sidecar is a full Envoy per pod, with its own memory, CPU and certificate. Ambient replaces that with one ztunnel per node, plus waypoints only where you need L7. For many small pods the difference adds up.
- Sidecar mode has real advantages: every pod has L7 features without extra hops, it's the mode with the longest history, and some features (for example EnvoyFilter on the proxy and VM workloads) are only available there. Check the current list in the migration guide.
- Operational differences matter as much as resources: upgrading a sidecar means restarting the pod, while ztunnel upgrades happen per node.
- **How to learn this:**
  - **Anchor:** Numbers beat opinions: per-pod Envoy memory and CPU versus one ztunnel per node plus waypoints.
  - **Inspect or break:** `kubectl top pod`, fortio percentiles in both namespaces, and a Job that never completes.
  - **Recall:** State the table's headline numbers without notes.
  - **Log and link:** Log surprises in `notes/mistakes.md`. Day 5 moves the namespace across.

### Do
1. Compare memory and CPU for the two copies of Bookinfo (metrics-server is already on lab-kubeadm):
   ```bash
   kubectl top pods -n bookinfo-sc --containers | sort -k4 -h
   kubectl top pods -n default
   kubectl top pods -n istio-system
   ```
   Add up the `istio-proxy` containers and compare with ztunnel plus the waypoint.
2. Measure latency for each mode with the same load from fortio (week 18's fortio pod is in `default`; deploy a second one in `bookinfo-sc`):
   ```bash
   cd ~/istio-1.32.* && kubectl -n bookinfo-sc apply -f samples/httpbin/sample-client/fortio-deploy.yaml
   kubectl -n bookinfo-sc exec deploy/fortio-deploy -c fortio -- fortio load -c 4 -qps 50 -t 30s http://productpage:9080/productpage
   kubectl exec deploy/fortio-deploy -c fortio -- fortio load -c 4 -qps 50 -t 30s http://productpage:9080/productpage
   ```
   Record p50 and p99 for each. Your numbers on one laptop are only roughly comparable, so note the conditions.
3. Restart a deployment in each namespace and time how long until it's ready (`time kubectl rollout status`). Look at the start-up of a sidecar pod: which container is ready first?
4. Run a Job in `bookinfo-sc` (`kubectl -n bookinfo-sc create job once --image=busybox -- sh -c 'echo done'`). Does it complete, or does the sidecar keep the pod running? Your answer tells you whether native sidecars are in use.
5. Write `notes/sidecar-vs-ambient.md` with rows for: memory per pod, total memory, p99 latency, restart needed to join, where L4 and L7 policy run, which routing APIs are supported, upgrade impact, and Job behaviour.
6. Commit: `git add notes && git commit -m "notes: sidecar vs ambient measurements"`.

**Break/fix.** Run the Job from step 4 and decide why it does or does not complete.

:::details Break/fix answer (try it first)
Classic sidecars keep a Job pod running after the main container exits, unless native sidecars (Kubernetes sidecar containers) are enabled. Under ambient the Job completes normally, because there is no sidecar in the pod.
:::

### Check yourself
- Roughly how much memory did the sidecars in `bookinfo-sc` use in total, compared with ztunnel and the waypoint?
- Why does joining sidecar mode need a restart and joining ambient doesn't?
- Name one feature that still needs sidecar mode.

Docs: side ambdata arch

## Day 5: Migrate the namespace to ambient
Goal: Move `bookinfo-sc` from sidecars to ambient following the official sequence, and note the window where L7 policy isn't enforced.

### Learn (25 min)
- The migration guide's order is: ambient components installed (you have them), then migrate policies, then switch each namespace by labelling it for ambient, enabling a waypoint, removing the injection label and restarting pods. Each step can be reversed, and sidecar and ambient workloads can talk to each other during the process.
- Policy changes: L4 AuthorizationPolicies keep working (ztunnel enforces them); L7 AuthorizationPolicies and RequestAuthentication move to the waypoint with `targetRefs`; VirtualServices should become HTTPRoutes (VirtualService support in ambient is Alpha); DestinationRule traffic policies stay; subsets used for routing become per-version Services.
- The guide warns that with L7 policies there is a window during which they aren't enforced: the old selector policies stop working when the sidecars go, and the new waypoint policies only apply once traffic flows through the waypoint. Plan for it.
- During a partial migration, traffic from a sidecar pod to an ambient pod skips the waypoint, so waypoint L7 policies don't apply to it. Mixing VirtualService and HTTPRoute for the same workload is not supported.
- **How to learn this:**
  - **Anchor:** Migration is ordered: turn on ambient, add the waypoint, then move policy; L7 policy has a gap in between.
  - **Inspect or break:** `istioctl ztunnel-config workloads`, `istioctl waypoint list` and your matrix before and after each step.
  - **Recall:** List the migration steps in order and name the gap.
  - **Log and link:** Log the gap you measured in `notes/mistakes.md`. Day 6 makes it repeatable.
- **Tutorial (optional):** [Migrate from Sidecar to Ambient](https://istio.io/latest/docs/ambient/migrate/). Go to: Migration strategy. Why: maps each sidecar resource to its ambient equivalent, which checks your migration order. About 15 min.

### Do
1. Read the migration guide for your exact release and list any differences from the steps below in `notes/week-19.md` before you start. Then put the namespace back in its Day 2 state, so there are real L7 policies to migrate: `kubectl apply -f apps/bookinfo-sc/authz.yaml`, and run `drills/istio/matrix-sc.sh`.
2. Prepare the new policies and routes beside the old ones, without applying yet: in `apps/bookinfo-sc/ambient/`, write a waypoint, rewrite each L7 AuthorizationPolicy to use `targetRefs` (kind `Service` for the service it protects), and keep only HTTPRoutes for routing. Leave the namespace default deny as it is.
3. Start a background check that shows errors during the switch:
   ```bash
   GW=$(kubectl -n bookinfo-sc get gateway bookinfo-gateway -o jsonpath='{.status.addresses[0].value}')
   while true; do printf '%s %s\n' "$(date +%T)" "$(curl -s -o /dev/null -w '%{http_code}' -m 2 http://$GW/productpage)"; sleep 1; done | tee /tmp/migrate.log
   ```
4. In another terminal, switch the namespace:
   ```bash
   kubectl apply -f apps/bookinfo-sc/ambient/waypoint.yaml
   kubectl label namespace bookinfo-sc istio.io/dataplane-mode=ambient istio.io/use-waypoint=waypoint
   kubectl label namespace bookinfo-sc istio-injection-
   kubectl -n bookinfo-sc delete authorizationpolicy productpage details-reviews ratings
   kubectl -n bookinfo-sc rollout restart deploy
   kubectl apply -f apps/bookinfo-sc/ambient/authz.yaml
   kubectl -n bookinfo-sc get pods          # back to 1/1
   ```
5. Check the result: `istioctl ztunnel-config workloads | grep bookinfo-sc` shows HBONE, `istioctl proxy-status` no longer lists Bookinfo pods, the matrix script gives the same answers as on Day 2, and the canary measurement still works. Count the non-200 lines in `/tmp/migrate.log`.
6. Write down in `notes/week-19.md` what changed: labels, which resources you deleted, rewrote or kept, and how long the error window lasted. Commit: `git add . && git commit -m "feat: migrate bookinfo-sc to ambient"`.

:::details Stuck? Reference solution (write yours first)
```yaml apps/bookinfo-sc/ambient/waypoint.yaml
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: waypoint
  namespace: bookinfo-sc
  labels:
    istio.io/waypoint-for: service
spec:
  gatewayClassName: istio-waypoint
  listeners:
    - name: mesh
      port: 15008
      protocol: HBONE
```
You can also generate this with `istioctl waypoint generate -n bookinfo-sc` and commit the output.
```yaml apps/bookinfo-sc/ambient/authz.yaml
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: productpage
  namespace: bookinfo-sc
spec:
  targetRefs:
    - {kind: Service, group: "", name: productpage}
  action: ALLOW
  rules:
    - from:
        - source:
            principals: ["cluster.local/ns/bookinfo-sc/sa/bookinfo-gateway-istio"]
---
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: details-reviews
  namespace: bookinfo-sc
spec:
  targetRefs:
    - {kind: Service, group: "", name: details}
    - {kind: Service, group: "", name: reviews}
  action: ALLOW
  rules:
    - from:
        - source:
            principals: ["cluster.local/ns/bookinfo-sc/sa/bookinfo-productpage"]
      to:
        - operation:
            methods: ["GET"]
---
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: ratings
  namespace: bookinfo-sc
spec:
  targetRefs:
    - {kind: Service, group: "", name: ratings}
  action: ALLOW
  rules:
    - from:
        - source:
            principals: ["cluster.local/ns/bookinfo-sc/sa/bookinfo-reviews"]
      to:
        - operation:
            methods: ["GET"]
```
The namespace `allow-nothing` policy now runs in ztunnel. Traffic from the waypoint to each pod must also be allowed at L4, or ztunnel denies it: if the matrix fails everywhere, add an ALLOW for the principal `cluster.local/ns/bookinfo-sc/sa/waypoint`, as you did in week 17.
:::

### Check yourself
- Why can't the old selector-based L7 policies simply be kept after the switch?
- What happens to a request from a sidecar pod in another namespace to `reviews` after the migration, with respect to the waypoint?
- How many failed requests did your background check record, and during which step?

Docs: ambmig wp authz

## Day 6 (weekend): Migrate back and forth, from git
Goal: Make the migration repeatable from the repo, reverse it, redo it, and clean up. Allow about 3 hours.

### Learn (10 min)
- A migration you can only do once by hand is risky. Writing both states as Kustomize overlays lets you switch with one command and review the difference in a pull request.
- Rolling back means the reverse order: remove the ambient label, add the injection label, restart, and restore the selector policies.
- **How to learn this:**
  - **Anchor:** Overlays make both modes first-class in git: base plus `sidecar/` and `ambient/`.
  - **Inspect or break:** `kubectl diff -k` between overlays and the matrix after each switch.
  - **Recall:** Describe what differs between the two overlays.
  - **Log and link:** Log any leftover object in `notes/mistakes.md`. Week 20 observes the mesh.

### Do
1. Restructure `apps/bookinfo-sc/` into `base/` (Bookinfo, client, Gateway) and two overlays, `sidecar/` (namespace with `istio-injection`, selector policies, VirtualService or HTTPRoute) and `ambient/` (namespace with the ambient labels, waypoint, `targetRefs` policies, HTTPRoutes).
2. Check the difference between the two: `diff <(kubectl kustomize apps/bookinfo-sc/sidecar) <(kubectl kustomize apps/bookinfo-sc/ambient)`.
3. Roll back to sidecar mode with the overlay: delete the objects that exist only in the ambient overlay (the diff lists them: the waypoint and the `targetRefs` policies), run `kubectl apply -k apps/bookinfo-sc/sidecar`, remove the ambient labels from the namespace (`kubectl label ns bookinfo-sc istio.io/dataplane-mode- istio.io/use-waypoint-`), restart the pods and run the matrix. Then migrate forward again with the ambient overlay in the Day 5 order.
4. Write a short procedure in `notes/week-19.md`: both directions, in order, with the checks to run after each step.
5. Clean up: delete `bookinfo-sc` (`kubectl delete -k apps/bookinfo-sc/ambient`) so lab-kubeadm runs one copy of Bookinfo again, and delete the Telemetry access-log resource if you don't want the logs. Keep the manifests in git.
6. Commit, push, open a pull request and merge it:
   ```bash
   git add . && git commit -m "notes: week 19 sidecar mode and migration" && git push -u origin phase-05/week-19-sidecar
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

**Break/fix.** Deliberately leave one ambient-only object behind when rolling back to the sidecar overlay.

:::details Break/fix answer (try it first)
A leftover `targetRefs` AuthorizationPolicy or waypoint label points at a waypoint that no longer applies, so policy is silently unenforced or traffic is misrouted. `kubectl diff -k` between overlays lists the objects to delete first.
:::

### Check yourself
- Could you migrate the namespace again tomorrow from the repo alone?
- Which step of the rollback is the one most likely to be forgotten?
- After this week, which mode would you choose for a new cluster, and what single feature might change your mind?

Docs: ambmig side kust

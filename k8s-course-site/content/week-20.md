---
week: 20
phase: 5
title: Observability and diagnostics
short: Observability and diagnostics
cluster: lab-kubeadm
branch: phase-05/week-20-observability
summary: Metrics with Prometheus and Grafana, the Kiali service graph, and distributed tracing. Learn the `istioctl` diagnostic commands (`analyze`, `proxy-status` and the ambient config commands) and use them to find problems.
lede: You add Prometheus, Grafana, Kiali and Jaeger to the mesh, learn which ambient component produces which signal, and practise the istioctl commands that show what each proxy actually received. By Sunday you have a runbook that maps a symptom to the command that explains it.
links: obs kiali analyze ambdebug
---
The addon manifests in `samples/addons/` of the Istio release are for learning: single replicas, no persistence, no authentication. That's fine for the lab, and the docs say clearly they're not for production.

### What you'll have by Sunday
- Prometheus, Grafana, Kiali and Jaeger in `istio-system`, from manifests pinned in `clusters/lab-kubeadm/istio/addons/`.
- Tracing turned on through Helm values and a Telemetry resource in git.
- `notes/mesh-runbook.md`: symptoms, the commands that diagnose them, and what good output looks like.

## Day 1: Metrics from ztunnel and waypoints
Goal: Install Prometheus and find the L4 and L7 metrics the ambient data plane produces.

### Learn (25 min)
- Istio's proxies export standard metrics without any change to the apps. In ambient mode, ztunnel reports L4 metrics (connections opened and closed, bytes sent and received, as `istio_tcp_*`), and waypoints and gateways report L7 metrics (`istio_requests_total`, `istio_request_duration_milliseconds`, request and response sizes).
- So a namespace with no waypoint has TCP metrics only. If you want request counts and response codes per service, that traffic must pass through a waypoint.
- Metrics carry labels such as `source_workload`, `destination_service_name`, `destination_version`, `response_code`, `reporter` and `connection_security_policy`. The `reporter` label tells you which proxy reported the number.
- Prometheus scrapes the proxies on their metrics ports. PromQL `rate()` over a counter gives a per-second rate; `sum by (label)` groups it.
- **How to learn this:**
  - **Anchor:** ztunnel emits TCP metrics (L4); only a waypoint emits `istio_requests_total` (L7).
  - **Inspect or break:** Port-forward to Prometheus and query `istio_tcp_connections_opened_total` and `istio_requests_total`.
  - **Recall:** Say which component produces which metric family.
  - **Log and link:** Log queries that returned nothing in `notes/mistakes.md`. Day 2 turns metrics into pictures.
- **Tutorial (optional):** [Querying Metrics from Prometheus](https://istio.io/latest/docs/tasks/observability/metrics/querying-metrics/). Go to: Querying Istio metrics. Why: shows example PromQL queries against the standard Istio request metrics. About 10 min.

### Do
1. Start the branch, copy the addon manifests into the repo, and install Prometheus:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-05/week-20-observability
   mkdir -p clusters/lab-kubeadm/istio/addons
   cp ~/istio-1.32.*/samples/addons/{prometheus,grafana,kiali,jaeger}.yaml clusters/lab-kubeadm/istio/addons/
   kubectl apply -f clusters/lab-kubeadm/istio/addons/prometheus.yaml
   kubectl -n istio-system rollout status deploy/prometheus
   ```
2. Generate steady traffic in a second terminal and leave it running for the week's labs:
   ```bash
   GW=$(kubectl get gateway bookinfo-gateway -o jsonpath='{.status.addresses[0].value}')
   while true; do curl -s -o /dev/null http://$GW/productpage; sleep 0.5; done
   ```
   If you set up HTTPS in week 18, use `curl -sk https://bookinfo.lab.test/productpage --resolve bookinfo.lab.test:443:$GW` instead.
3. Open Prometheus (`istioctl dashboard prometheus`; add `--browser=false` and open the printed URL yourself if needed) and run these queries:
   ```text
   sum by (destination_service_name, response_code) (rate(istio_requests_total[1m]))
   sum by (destination_version) (rate(istio_requests_total{destination_service_name="reviews"}[1m]))
   sum by (source_workload, destination_workload) (rate(istio_tcp_sent_bytes_total[1m]))
   histogram_quantile(0.99, sum by (le, destination_service_name) (rate(istio_request_duration_milliseconds_bucket[1m])))
   ```
4. Find out which proxy reports what: `count by (reporter, pod) (istio_requests_total)` and the same for `istio_tcp_connections_opened_total`. Note which pods are ztunnel and which are the waypoint or the gateway.
5. Break it on purpose: remove the waypoint from `default` (`kubectl label ns default istio.io/use-waypoint-`). After a minute, `istio_requests_total` for `reviews` stops increasing, but the TCP metrics carry on. Put the label back.
6. Save your useful queries in `notes/mesh-runbook.md` and commit: `git add . && git commit -m "feat: prometheus addon and mesh queries"`.

**Break/fix.** Step 5 above: remove the waypoint label and watch the metrics.

:::details Break/fix answer (try it first)
`istio_requests_total` for the destination stops increasing, because only the waypoint produces L7 metrics. The ztunnel TCP metrics carry on. Re-label the namespace.
:::

### Check yourself
- Which component reports `istio_requests_total` for calls to `reviews`, and which reports `istio_tcp_sent_bytes_total`?
- Why did request metrics stop when you removed the waypoint label?
- How would you write the error rate of `ratings` as a single PromQL expression?

Docs: obs prom promq

## Day 2: Grafana dashboards and the Kiali graph
Goal: Read the mesh through Grafana's Istio dashboards and Kiali's service graph, and spot a failure from the pictures alone.

### Learn (20 min)
- The Grafana addon comes with Istio dashboards already loaded: mesh, service, workload, control plane, and ztunnel. They're PromQL over the same metrics you queried yesterday.
- Kiali builds a service graph from the metrics and adds Istio's configuration: it shows which edges use mTLS, traffic split by version, response codes, and validation warnings on your Istio resources.
- Kiali needs Prometheus for the graph and can link to Grafana and Jaeger. Its view is only as good as the metrics: traffic that nothing reports is invisible.
- **How to learn this:**
  - **Anchor:** Grafana shows rates and Kiali shows topology; a failure appears as a red edge before you know the cause.
  - **Inspect or break:** Kiali graph while `ratings-v1` is scaled to zero, plus Kiali's Istio Config validations.
  - **Recall:** Describe what a red edge tells you and what it does not.
  - **Log and link:** Log the symptom-to-cause mapping in `notes/mistakes.md`. Day 3 adds traces.
- **Tutorial (optional):** [Visualizing Your Mesh](https://istio.io/latest/docs/tasks/observability/kiali/). Go to: Generating a graph. Why: is a guided tour of the Kiali graph and its display options. About 15 min.

### Do
1. Install Grafana and Kiali and open them:
   ```bash
   kubectl apply -f clusters/lab-kubeadm/istio/addons/grafana.yaml -f clusters/lab-kubeadm/istio/addons/kiali.yaml
   kubectl -n istio-system rollout status deploy/kiali
   istioctl dashboard kiali &
   istioctl dashboard grafana &
   ```
2. In Grafana, open the Istio Service dashboard for `reviews.default.svc.cluster.local` and the ztunnel dashboard. Find request rate, success rate and p99 latency for `reviews`.
3. In Kiali, open Traffic Graph for `default`. Turn on the display options for traffic distribution, response time and security. Find the padlocks (mTLS) and the waypoint.
4. Apply week 18's canary at 50/50 between `reviews-v1` and `reviews-v3`. Watch the graph show the split within a minute or two, and compare with `drills/istio/split.sh`.
5. Break it on purpose: scale `ratings-v1` to zero replicas. Watch the edge from `reviews` to `ratings` turn red and the Grafana success rate drop. Then open Kiali's Istio Config list and see whether it flags anything. Scale `ratings-v1` back to 1.
6. Commit the addon manifests: `git add clusters && git commit -m "feat: grafana and kiali addons"`.

**Break/fix.** Step 5 above: scale `ratings-v1` to zero.

:::details Break/fix answer (try it first)
The `reviews` to `ratings` edge turns red and the success rate drops. Kiali's Istio Config list flags nothing, because no Istio config is wrong: the failure is a missing workload, which is why topology and validation answer different questions.
:::

### Check yourself
- Which Grafana dashboard would you open first for "the product page is slow"?
- What does Kiali show for an edge whose traffic is not mTLS?
- Why can Kiali not show calls between two pods outside the mesh?

Docs: kiali graf obs

## Day 3: Distributed tracing
Goal: Send traces from the waypoint and gateway to Jaeger, and follow one product page request through every service.

### Learn (25 min)
- A trace is the path of one request through many services, made of spans. The proxies create spans automatically, but each app must forward the trace headers (`traceparent`, or the B3 `x-b3-*` headers) from the request it received to the requests it makes. Bookinfo does this; your own apps must too.
- In ambient mode, spans come from the L7 proxies: waypoints and gateways. ztunnel works at L4 and doesn't create request spans.
- Istio sends traces to an extension provider defined in `meshConfig.extensionProviders`, and the Telemetry API chooses which provider is used and the sampling rate. The default sampling is 1%, so in a lab you raise it to see traces quickly.
- With the Helm install, mesh configuration goes into `istiod-values.yaml` under `meshConfig`, and `helm upgrade` applies it.
- **How to learn this:**
  - **Anchor:** A trace follows one request through hops, but the app must forward trace headers for spans to join.
  - **Inspect or break:** Jaeger UI for a slow trace after a 2-second delay and the spans' parent links.
  - **Recall:** Name the headers that must be propagated.
  - **Log and link:** Log any broken trace in `notes/mistakes.md`. Day 4 covers the diagnostic CLI.
- **Tutorial (optional):** [Jaeger](https://istio.io/latest/docs/tasks/observability/distributed-tracing/jaeger/). Go to: Enable tracing. Why: explains the default 1% sampling rate and how to find a trace in the dashboard. About 15 min.

### Do
1. Install Jaeger: `kubectl apply -f clusters/lab-kubeadm/istio/addons/jaeger.yaml`, then `kubectl -n istio-system get svc | grep -E 'jaeger|tracing|zipkin'` and note the collector Service and its OTLP gRPC port (4317).
2. Add the provider to the istiod values and upgrade:
   ```yaml clusters/lab-kubeadm/istio/istiod-values.yaml
   profile: ambient
   meshConfig:
     enableTracing: true
     extensionProviders:
       - name: jaeger
         opentelemetry:
           service: jaeger-collector.istio-system.svc.cluster.local
           port: 4317
   ```
   ```bash
   cd ~/k8s-lab/clusters/lab-kubeadm/istio
   helm upgrade istiod istio/istiod -n istio-system --version $V -f istiod-values.yaml --wait
   kubectl -n istio-system get cm istio -o yaml | grep -A5 extensionProviders
   ```
   Check the Service name against step 1 and the Jaeger task in the docs for your release.
3. Turn tracing on for the mesh with a Telemetry resource. If you already have `mesh-default` from week 19's access logs, add `tracing` to it rather than creating a second one:
   ```yaml clusters/lab-kubeadm/istio/telemetry.yaml
   apiVersion: telemetry.istio.io/v1
   kind: Telemetry
   metadata:
     name: mesh-default
     namespace: istio-system
   spec:
     tracing:
       - providers:
           - name: jaeger
         randomSamplingPercentage: 100
     accessLogging:
       - providers:
           - name: envoy
   ```
4. Restart the waypoint and the gateway so they pick up the change cleanly (`kubectl rollout restart deploy/waypoint deploy/bookinfo-gateway-istio`), send traffic, then open `istioctl dashboard jaeger` and find traces for `productpage.default`. Open one and list the spans.
5. Break it on purpose: apply week 18's 2-second delay on `ratings`. Find a slow trace and see which span holds the two seconds. Remove the fault.
6. Commit: `git add . && git commit -m "feat: tracing to jaeger with telemetry api"`. Lower the sampling to 10 later in the week, because 100% creates a lot of data.

**Break/fix.** Step 5 above: the 2-second delay on `ratings`, found from a trace.

:::details Break/fix answer (try it first)
The slow trace shows one long span on the `ratings` call (or in `reviews` waiting for it). The gap between parent and child spans tells you where the time went.
:::

### Check yourself
- Why must the application itself forward trace headers?
- Which ambient components create spans, and which doesn't?
- What two pieces of configuration does tracing need, and where does each live?

Docs: jaeger otel telref

## Day 4: The istioctl diagnostic commands
Goal: Learn what each `istioctl` diagnostic command shows, and what healthy output looks like, before you need it.

### Learn (25 min)
- `istioctl analyze` checks your Istio and Gateway API resources for mistakes (unknown hosts, missing subsets, conflicting objects, namespaces that aren't labelled) and gives each problem a code. It works on the cluster or on files before you apply them (`istioctl analyze -f file.yaml`).
- `istioctl proxy-status` lists every Envoy (sidecars, gateways, waypoints) connected to istiod and whether each has the latest configuration (`SYNCED`). `proxy-config` then shows what one Envoy has: `listeners`, `routes`, `clusters`, `endpoints`, `secret`, and `log` to change its log level.
- Ambient has its own commands. `istioctl ztunnel-config` shows what ztunnel knows: `workloads`, `services`, `policies`, `certificates`, `connections`, and `log`. `istioctl waypoint list` and `waypoint status` show waypoints and whether they're ready.
- `istioctl x describe pod <pod>` summarises the Istio configuration that applies to a pod. Commands under `x` are experimental and their output can change between releases.
- **How to learn this:**
  - **Anchor:** istioctl answers three questions: is config valid (`analyze`), what does the proxy know (`proxy-config`, `ztunnel-config`), and is it in sync (`proxy-status`).
  - **Inspect or break:** Run each command on a healthy mesh first, so you know what normal looks like.
  - **Recall:** Match each command to the question it answers without notes.
  - **Log and link:** Log analyser codes you met in `notes/mistakes.md`. Day 5 tests you with faults.
- **Tutorial (optional):** [Troubleshoot connectivity issues with ztunnel](https://istio.io/latest/docs/ambient/usage/troubleshoot-ztunnel/). Go to: Viewing ztunnel proxy state. Why: shows what healthy ztunnel state and logs look like, using the commands this day teaches. About 15 min.

### Do
1. Run each command against healthy Bookinfo and save a short sample of good output to `notes/mesh-runbook.md`:
   ```bash
   istioctl analyze -A
   istioctl proxy-status
   istioctl waypoint list -A && istioctl waypoint status -n default
   istioctl ztunnel-config workloads | head
   istioctl ztunnel-config services | grep default
   istioctl ztunnel-config policies
   istioctl ztunnel-config certificates | head
   istioctl ztunnel-config connections | head
   istioctl x describe pod $(kubectl get pod -l app=reviews,version=v1 -o name | cut -d/ -f2)
   ```
2. Look inside the waypoint: which routes and clusters it has for `reviews`, and the endpoints behind them.
   ```bash
   istioctl proxy-config routes deploy/waypoint | grep reviews
   istioctl proxy-config clusters deploy/waypoint | grep reviews
   istioctl proxy-config endpoints deploy/waypoint | grep reviews
   ```
3. Turn up logging for one component and read it: `istioctl proxy-config log deploy/waypoint --level debug` for a minute, then back to `warning`; `istioctl ztunnel-config log` to see ztunnel's levels; `kubectl -n istio-system logs ds/ztunnel --tail 20`.
4. Check files before applying them: run `istioctl analyze -f` on every manifest under `apps/bookinfo/` and fix any warning that isn't expected.
5. Break it on purpose: create an HTTPRoute for a Service `reviewz` that doesn't exist, and a DestinationRule for host `ratings` with no matching pods' labels in a subset. Run `istioctl analyze` and record the codes it reports. Delete both.
6. Build a table in `notes/mesh-runbook.md` with columns "I want to know..." and "command", covering at least ten questions. Commit: `git add notes && git commit -m "notes: istioctl diagnostics"`.

**Break/fix.** Step 5 above: an HTTPRoute to a missing Service and a DestinationRule subset that matches nothing.

:::details Break/fix answer (try it first)
`istioctl analyze` reports a reference to a missing service and a subset with no matching pods (IST codes you should note). Delete both objects afterwards.
:::

### Check yourself
- What does `STALE` in `istioctl proxy-status` tell you, and what would you check next?
- Which command shows whether ztunnel thinks a pod is captured by the mesh?
- How do you see the endpoints a waypoint will send `reviews` traffic to?

Docs: analyze proxycmd ambdebug wpdebug

## Day 5: Find the problem
Goal: Diagnose three faults using only telemetry and `istioctl`, before reading the answer.

### Learn (15 min)
- A good order for mesh problems: is the pod in the mesh (`ztunnel-config workloads`, `proxy-status`)? Is the configuration valid (`analyze`)? Did the proxy receive it (`proxy-config`)? What do the metrics and access logs say about the failing calls (response codes and flags)?
- Envoy access logs include response flags that explain failures: for example `UH` (no healthy upstream), `NR` (no route), `UF` (upstream connection failure) and `RBAC` denials. The access log page in the docs lists them.
- Kiali is fastest for "where", metrics for "how much", traces for "which hop is slow", and istioctl for "why".
- **How to learn this:**
  - **Anchor:** Diagnose by layer: gateway, waypoint, ztunnel, then control plane.
  - **Inspect or break:** Metrics, Kiali and `istioctl` only; do not read the manifest first.
  - **Recall:** Time yourself on each fault and say the first command you ran.
  - **Log and link:** Log each fault and fix in `notes/mistakes.md`. Day 6 turns this into a runbook.

### Do
1. For each fault, run the setup command, then find the cause with the tools from this week. Write your diagnosis in `notes/week-20.md` before you open the answer.
2. Fault A, setup:
   ```bash
   kubectl apply -f - <<'EOF'
   apiVersion: networking.istio.io/v1
   kind: DestinationRule
   metadata:
     name: details
     namespace: default
   spec:
     host: details
     trafficPolicy:
       connectionPool:
         http:
           http1MaxPendingRequests: 1
           maxRequestsPerConnection: 1
       outlierDetection:
         consecutive5xxErrors: 1
         interval: 1s
         baseEjectionTime: 3m
   EOF
   kubectl exec deploy/fortio-deploy -c fortio -- fortio load -c 5 -qps 0 -n 200 -quiet http://details:9080/details/0
   ```
3. Fault B, setup: `kubectl label ns default istio.io/use-waypoint=waypont --overwrite`. Then check whether week 18's canary HTTPRoute still splits traffic.
4. Fault C, setup: `kubectl patch svc ratings --type=json -p '[{"op":"replace","path":"/spec/ports/0/targetPort","value":9081}]'`.
5. Clear all three when you're done (the answers include the fixes), and confirm `istioctl analyze -A` is clean and Kiali's graph is green.

:::details Fault A: answer
The DestinationRule allows one pending request and one request per connection. Under fortio's five concurrent connections, requests overflow the connection pool and the waypoint answers 503 itself (response flag `UO` in the waypoint access log). If upstream errors also occur, the aggressive outlier detection can eject the only `details` pod for three minutes, and then you see `UH`. Find it with fortio's code counts, Kiali (red edge to `details`), `kubectl logs deploy/waypoint --tail 20`, and `istioctl proxy-config clusters deploy/waypoint | grep details`. Fix: `kubectl delete destinationrule details`, or re-apply the one from `destination-rule-all.yaml`.
:::

:::details Fault B: answer
The namespace now points at a waypoint called `waypont` that doesn't exist, so traffic to services in `default` no longer reaches an L7 proxy. Note what your release does with it (requests fail, or flow without L7 routing): either way the canary split stops. `istioctl analyze` and `istioctl ztunnel-config services` show the missing waypoint, and request metrics from the real waypoint stop. Fix: `kubectl label ns default istio.io/use-waypoint=waypoint --overwrite`.
:::

:::details Fault C: answer
The `ratings` Service now sends traffic to port 9081, where nothing listens. Product pages say ratings are unavailable; access logs show connection failures (`UF` or a reset) to `ratings`; `kubectl get endpointslices -l kubernetes.io/service-name=ratings` shows port 9081. `istioctl analyze` may say nothing, because this is a Kubernetes mistake, not an Istio one. Fix: patch `targetPort` back to 9080.
:::

### Check yourself
- Which fault did telemetry find fastest, and which needed istioctl?
- What response flag pointed you at the cause of fault A?
- Why might `istioctl analyze` miss fault C?

Docs: analyze accesslog ambdebug

## Day 6 (weekend): Observability in git, and a runbook
Goal: Make the observability setup rebuildable from the repo and finish a runbook you'd trust at 2am. Allow about 3 hours.

### Learn (10 min)
- Everything you set up this week is configuration: addon manifests, Helm values and Telemetry resources. If it isn't in git, you can't rebuild it in week 30.
- A runbook is worth having only if each entry names the command and what good and bad output look like.
- **How to learn this:**
  - **Anchor:** A runbook is the diagnostic order you would trust at 2am.
  - **Inspect or break:** Run the runbook against a fault someone else injects.
  - **Recall:** Recite the first five commands of your runbook.
  - **Log and link:** Log runbook gaps in `notes/mistakes.md`. Week 21 drills these faults.

### Do
1. Add a `kustomization.yaml` to `clusters/lab-kubeadm/istio/addons/` listing the four addons, and add the Telemetry file to `clusters/lab-kubeadm/istio/`. Update `install.sh` to apply both after the Helm releases.
2. Test the rebuild: delete the addons (`kubectl delete -k clusters/lab-kubeadm/istio/addons`), run your install script, and confirm Kiali, Grafana and Jaeger work again with no manual steps.
3. Set tracing sampling to 10%, apply it, and commit the change.
4. Finish `notes/mesh-runbook.md` with sections: "pod not in mesh", "request denied", "route not applied", "slow requests", "connection refused or reset", and "control plane unhealthy". Each gets the commands in order and what you expect to see.
5. Write `notes/week-20.md` with what you learned, then commit, push, open a pull request and merge it:
   ```bash
   git add . && git commit -m "notes: week 20 observability" && git push -u origin phase-05/week-20-observability
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

**Break/fix.** After the rebuild, remove the Prometheus Service by hand and see what Kiali and Grafana say.

:::details Break/fix answer (try it first)
Kiali shows empty graphs and an error banner, and Grafana panels show no data, while the mesh itself is healthy. Observability failures and mesh failures look alike on screen, so check Prometheus targets first.
:::

### Check yourself
- Could you rebuild Prometheus, Grafana, Kiali, Jaeger and tracing from the repo with one script?
- Which runbook section would have solved each of Day 5's faults?
- What would you change in the addons before using them anywhere other than a lab?

Docs: obs kiali analyze

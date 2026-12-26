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
Until now you have checked the mesh one request at a time: a `curl`, a matrix script, a log line. That doesn't scale. This week you add the tools that watch *every* request: **metrics** (numbers over time, in Prometheus and Grafana), a **service graph** (Kiali), **traces** (Jaeger: one request followed through every service), and the `istioctl` commands that show what each proxy was actually told. The week ends with a runbook: a symptom on the left, the command that explains it on the right.

The addon manifests in `samples/addons/` of the Istio release are for learning: single replicas, no persistence, no login. That's fine for the lab, and the Istio docs say clearly they are not for production. Each day has the usual shape: **Learn**, **Do** (with what you should see), **Check yourself**. This page was written for Istio 1.32; where output or command names can differ between releases, the text says so.

### This week's git habit
- Work on the branch `phase-05/week-20-observability`, created on Day 1.
- Each day ends with a commit, for example `feat: prometheus addon and mesh queries`.
- Addon manifests go in `clusters/lab-kubeadm/istio/addons/`; the runbook grows in `notes/mesh-runbook.md`.
- Day 6 ends with a push, a pull request and a merge.

### What you'll have by Sunday
- Prometheus, Grafana, Kiali and Jaeger in `istio-system`, from manifests pinned in `clusters/lab-kubeadm/istio/addons/`.
- Tracing turned on through Helm values and a Telemetry resource in git.
- `notes/mesh-runbook.md`: symptoms, the commands that diagnose them, and what good output looks like.

## Day 1: Metrics from ztunnel and waypoints
Goal: Install Prometheus and find the L4 and L7 metrics the ambient data plane produces.

:::note
**Outside reading needed today: none.** This page teaches the PromQL you need. The links at the bottom are optional.
:::

### Learn (25 min)

#### The problem: you can't `curl` your way to the big picture
"Is `reviews` failing?" A single `curl` tells you about one request. You want to know: how many requests per second, how many failed, how slow the slowest ones were, over the last hour. That's what **metrics** are for: numbers that every proxy keeps counting, collected every few seconds and stored as a history.

#### Meters in every room
Think of a building with an electricity meter in every room. Nobody stands and watches the meters; once in a while someone walks round, writes down every reading with the time, and files it. Later you can ask "how fast was room 3 using power at 2pm?" by comparing two readings.
- Each Istio proxy is a **meter**: it keeps counters such as "requests so far: 18,402".
- **Prometheus** is the person walking round: it **scrapes** (fetches) every proxy's counters every 15 seconds or so and stores them with timestamps.
- **PromQL** is how you ask questions of the stored readings.

Where the analogy breaks: proxy counters reset to zero when the pod restarts. PromQL's `rate()` knows this and handles it.

#### Who counts what in ambient mode
This is the key idea for today. Each proxy can only count what it can see.
- **ztunnel** works at L4. It sees connections and bytes, never HTTP. It produces `istio_tcp_connections_opened_total`, `istio_tcp_connections_closed_total`, `istio_tcp_sent_bytes_total` and `istio_tcp_received_bytes_total`.
- **Waypoints and gateways** are Envoys that read HTTP. They produce `istio_requests_total` (a count of requests, with the response code), `istio_request_duration_milliseconds` (how long requests took), and request and response sizes.

So a namespace with **no waypoint has only TCP metrics**. If you want "how many 500s did `ratings` return", that traffic must pass through a waypoint (or a gateway).

```text Who reports what
client pod ──▶ ztunnel ──▶ waypoint ──▶ ztunnel ──▶ server pod
               istio_tcp_*  istio_requests_total   istio_tcp_*
                            istio_request_duration_milliseconds
```

#### Labels: the columns of the spreadsheet
Every metric value carries **labels** that say what it's about. Useful ones: `source_workload`, `destination_service_name`, `destination_workload`, `destination_version`, `response_code`, `connection_security_policy` (`mutual_tls` or not), and `reporter`, which says which proxy wrote the number down. You'll look at `reporter` values in step 4 rather than trust a list here, because they differ between ztunnel, waypoints and gateways and have changed across releases.

#### Just enough PromQL
- `istio_requests_total` on its own is a counter that only goes up. Not useful by itself.
- `rate(istio_requests_total[1m])`: "per second, averaged over the last minute". This is what you usually want.
- `sum by (destination_service_name) (...)`: add up all the series, keeping one line per service. Like a pivot table.
- `{response_code=~"5.."}`: a filter; `=~` means "matches this pattern", so `5..` is any 5xx.
- `histogram_quantile(0.99, ...)`: the p99 latency from a histogram's `_bucket` series. Always `sum by (le, ...)` first; `le` is the bucket boundary label and must survive the sum.

```text A query, annotated
sum by (destination_service_name, response_code)   # one line per service and status code
  (rate(                                            # per-second rate...
     istio_requests_total[1m]                       # ...of the request counter, over 1 minute
  ))
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| Metric | A named number tracked over time, such as a request count |
| Counter | A metric that only goes up (until the process restarts) |
| Scrape | Prometheus fetching a target's current metrics over HTTP |
| Label | A key=value on a metric saying what it describes |
| `rate()` | Per-second increase of a counter over a time window |
| Histogram | Counts of requests in time buckets, used to work out percentiles |
| `reporter` | Label saying which proxy recorded the value |

### Do

1. **Start the branch, copy the addons into the repo, install Prometheus.**
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-05/week-20-observability
   mkdir -p clusters/lab-kubeadm/istio/addons
   cp ~/istio-1.32.*/samples/addons/{prometheus,grafana,kiali,jaeger}.yaml clusters/lab-kubeadm/istio/addons/
   kubectl apply -f clusters/lab-kubeadm/istio/addons/prometheus.yaml
   kubectl -n istio-system rollout status deploy/prometheus
   ```
   You should see a list of `created` objects (a ServiceAccount, ConfigMap, ClusterRole, Service, Deployment) and then `deployment "prometheus" successfully rolled out`. You copy the files into git rather than applying them from the release folder, so you can rebuild exactly the same thing later.

2. **Make steady traffic.** In a second terminal, and leave it running all week:
   ```bash
   GW=$(kubectl get gateway bookinfo-gateway -o jsonpath='{.status.addresses[0].value}')
   while true; do curl -s -o /dev/null http://$GW/productpage; sleep 0.5; done
   ```
   It prints nothing; that's normal. If you set up HTTPS in week 18 and prefer to use it, send the requests with this instead:
   ```bash
   while true; do curl -sk -o /dev/null --resolve bookinfo.lab.test:443:$GW https://bookinfo.lab.test/productpage; sleep 0.5; done
   ```
   Without traffic, every rate below is zero.

3. **Open Prometheus and run four queries.**
   ```bash
   istioctl dashboard prometheus --browser=false
   ```
   It prints `http://localhost:9090` and keeps running (stop it later with `Ctrl+C`). Open that address in a browser on the same machine. If your browser is on a different machine, add `--address 0.0.0.0` and use the host's IP instead of `localhost`. Paste each query into the box, press **Execute**, and switch to the **Graph** tab:
   ```text
   sum by (destination_service_name, response_code) (rate(istio_requests_total[1m]))
   sum by (destination_version) (rate(istio_requests_total{destination_service_name="reviews"}[1m]))
   sum by (source_workload, destination_workload) (rate(istio_tcp_sent_bytes_total[1m]))
   histogram_quantile(0.99, sum by (le, destination_service_name) (rate(istio_request_duration_milliseconds_bucket[1m])))
   ```
   You should see, roughly: (1) one line per service and code, nearly all `200`, around 2 requests per second for `productpage` (your loop sends two a second); (2) the `reviews` traffic split by version, in the proportions your week 18 canary left; (3) bytes per second between workloads; (4) p99 latency per service in milliseconds. An empty result ("no data") usually means no traffic yet, or a typo in a label name: labels are case sensitive.

4. **Find out which proxy reports what.**
   ```text
   count by (reporter, pod) (istio_requests_total)
   count by (reporter, pod) (istio_tcp_connections_opened_total)
   ```
   You should see that `istio_requests_total` comes from the `waypoint-...` and `bookinfo-gateway-istio-...` pods, and the `istio_tcp_*` counters come mostly from `ztunnel-...` pods. Write down the `reporter` values you see for each; in some releases the waypoint reports as `waypoint`, in others as `destination`. If your Prometheus labels the pod as `kubernetes_pod_name` instead of `pod`, use that.

5. **Break it: remove the waypoint.**
   ```bash
   kubectl label ns default istio.io/use-waypoint-
   ```
   Wait two minutes, then re-run the first two queries from step 3 and a TCP one:
   ```text
   sum by (destination_service_name) (rate(istio_requests_total{destination_service_name="reviews"}[1m]))
   sum by (destination_workload) (rate(istio_tcp_sent_bytes_total{destination_workload=~"reviews.*"}[1m]))
   ```
   You should see the `reviews` request rate fall to zero (the graph line drops away), while the TCP bytes to `reviews` carry on. The app still works; you just lost the L7 view, because nothing that reads HTTP is in the path any more. (`productpage` keeps request metrics, because the gateway reports them.) Put the label back:
   ```bash
   kubectl label ns default istio.io/use-waypoint=waypoint
   ```

6. **Save your queries and commit.** Start `notes/mesh-runbook.md` with a "Queries" section: each query, one line saying what it answers. Then:
   ```bash
   git add clusters/lab-kubeadm/istio/addons notes && git commit -m "feat: prometheus addon and mesh queries"
   ```

### Check yourself

:::details Which component reports `istio_requests_total` for calls to `reviews`, and which reports `istio_tcp_sent_bytes_total`?
The waypoint reports `istio_requests_total` (it reads HTTP). ztunnel reports the `istio_tcp_*` metrics (it only sees connections and bytes).
:::

:::details Why did request metrics for `reviews` stop when you removed the waypoint label?
Traffic to `reviews` stopped passing through the waypoint, and ztunnel can't see HTTP requests, so nothing counted them. Connections and bytes were still counted by ztunnel.
:::

:::details How would you write the error rate of `ratings` as a single PromQL expression?
`sum(rate(istio_requests_total{destination_service_name="ratings",response_code=~"5.."}[5m])) / sum(rate(istio_requests_total{destination_service_name="ratings"}[5m]))`. The share of requests to `ratings` that returned 5xx, between 0 and 1.
:::

:::details Why `rate()` and not the raw counter?
A counter only goes up and resets when a proxy restarts, so its raw value means little. `rate()` turns it into "per second over the window" and handles the resets.
:::

### Extra reading (optional, not needed to finish today)
- [Querying Metrics from Prometheus](https://istio.io/latest/docs/tasks/observability/metrics/querying-metrics/): more example queries against Istio metrics.
- [PromQL basics](https://prometheus.io/docs/prometheus/latest/querying/basics/): the full query language, for when you want more than this page.

Docs: obs prom promq

## Day 2: Grafana dashboards and the Kiali graph
Goal: Read the mesh through Grafana's Istio dashboards and Kiali's service graph, and spot a failure from the pictures alone.

:::note
**Outside reading needed today: none.** This page tells you where to click. The link at the bottom is an optional guided tour of Kiali.
:::

### Learn (20 min)

#### From numbers to pictures
Yesterday's PromQL answers precise questions, but you have to know which question to ask. When something is wrong and you don't know what, you want a picture that shows the whole mesh at a glance and makes the broken part stand out. Two tools do that, in different ways:

- **Grafana** draws **dashboards**: panels of graphs over time, each one a PromQL query like the ones you wrote yesterday. Good for "how much, how fast, since when".
- **Kiali** draws a **map**: boxes for services and workloads, arrows (edges) for traffic between them, coloured by health. Good for "where".

#### The airport analogy
Grafana is the airport's statistics office: charts of flights per hour, average delay, cancellations, over the last day. Kiali is the departures map on the wall: every route drawn as a line, and the one with cancellations flashing red. You glance at the map to find *where* the trouble is, then go to the statistics office to see *how much* and *since when*. Neither tells you *why* the flight was cancelled; that takes the logs and the `istioctl` tools (Day 4).

#### What Grafana gives you
The Grafana addon comes with Istio's dashboards already loaded. The ones you'll use:
- **Istio Mesh Dashboard**: every service, request rate, success rate, latency. The front page.
- **Istio Service Dashboard**: one service in detail, split into who calls it and what it calls.
- **Istio Workload Dashboard**: the same for one workload (a Deployment).
- **Istio Control Plane Dashboard**: istiod's health: config pushes, connected proxies.
- **Istio Ztunnel Dashboard**: ztunnel's connections and resources per node.

Dashboard names can shift slightly between releases; look in the **Istio** folder.

#### What Kiali adds
Kiali reads the same metrics from Prometheus, and *also* reads your Istio and Gateway API objects from the cluster. So it can show things the metrics alone can't: which edges are mTLS (a padlock), how traffic splits across versions, and **validation warnings** on your configuration (for example a route pointing at a Service that doesn't exist).

The important limitation: **Kiali only draws what something reported.** Traffic that no proxy counted is invisible. No waypoint means no HTTP edges for that service; a pod outside the mesh shows up only as "unknown" where a mesh proxy received its traffic.

```text Reading a Kiali edge
productpage ──── 2.0 rps, 100% ───▶ reviews        green: requests succeed
reviews     ──── 1.3 rps,  0%  ───▶ ratings        red: requests fail (mostly 5xx)
   a padlock icon on an edge = mutual TLS
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| Dashboard | A page of graphs, each a saved query |
| Panel | One graph on a dashboard |
| Service graph | A map of services (nodes) and the traffic between them (edges) |
| Edge | An arrow in the graph: traffic from one node to another |
| Validation | Kiali checking your Istio objects for mistakes |
| rps | Requests per second |

### Do

1. **Install Grafana and Kiali, and open them.**
   ```bash
   cd ~/k8s-lab
   kubectl apply -f clusters/lab-kubeadm/istio/addons/grafana.yaml -f clusters/lab-kubeadm/istio/addons/kiali.yaml
   kubectl -n istio-system rollout status deploy/grafana
   kubectl -n istio-system rollout status deploy/kiali
   istioctl dashboard kiali --browser=false &
   istioctl dashboard grafana --browser=false &
   ```
   The `&` runs each in the background, so both stay open. You should see two lines like `http://localhost:20001/kiali` and `http://localhost:3000`. Open them in a browser on the same machine (or add `--address 0.0.0.0` as yesterday). When you're done for the day, stop them:
   ```bash
   jobs
   kill %1 %2
   ```
   If Kiali says it can't reach Prometheus, check yesterday's `prometheus` Deployment is still running.

2. **Grafana: find three numbers for `reviews`.** In Grafana, open **Dashboards**, the **Istio** folder, then **Istio Service Dashboard**. Pick `reviews.default.svc.cluster.local` in the **Service** drop-down at the top. Find the panels for request volume, success rate (non-5xx) and request duration. Write down request rate, success rate and p99 latency for `reviews` in `notes/week-20.md`. Then open the **Istio Ztunnel Dashboard** and find the number of connections per ztunnel. You should see `reviews` at a steady rate (about 2 rps from your loop), a success rate near 100%, and a p99 of tens of milliseconds.

3. **Kiali: read the graph.** In Kiali, open **Traffic Graph**, choose namespace `default`, and in **Display** tick **Traffic Distribution**, **Response Time** and **Security**. You should see a left-to-right picture: the gateway, then `productpage`, then `details` and `reviews` (with its versions), then `ratings`. Find the padlocks (mTLS) and find the waypoint (newer Kiali versions show it as a node or let you show waypoints in **Display**; where it appears varies by version). Green edges are healthy.

4. **Watch a canary in the picture.** Apply week 18's canary at 50/50 between `reviews-v1` and `reviews-v3` (edit the weights in `apps/bookinfo/routing/reviews-canary.yaml`, or apply an edited copy), then run the measuring script:
   ```bash
   kubectl apply -f apps/bookinfo/routing/reviews-canary.yaml
   drills/istio/split.sh
   ```
   You should see roughly 50/50 from the script. In Kiali, within a minute or two (the graph uses the last minute of metrics by default), the edges into `reviews-v1` and `reviews-v3` show about 50% each with Traffic Distribution on. Picture and measurement should agree.

5. **Break it: remove a workload.**
   ```bash
   kubectl scale deploy ratings-v1 --replicas=0
   ```
   Watch for two minutes. You should see the edge from `reviews` to `ratings` turn red in Kiali, and in Grafana the success rate for `ratings` drop on the Istio Service Dashboard. The product page now says "Ratings service is currently unavailable" for `v2`/`v3`. Now open Kiali's **Istio Config** list for `default`: you should see no new warnings, because no configuration is wrong. A missing workload isn't a config mistake. Scale it back:
   ```bash
   kubectl scale deploy ratings-v1 --replicas=1
   ```
   The edge goes back to green after a minute or two.

6. **Commit the addon manifests.**
   ```bash
   git add clusters notes && git commit -m "feat: grafana and kiali addons"
   ```
   If you edited the canary file in step 4, put it back and re-apply it, so git and cluster agree:
   ```bash
   git checkout apps/bookinfo/routing/reviews-canary.yaml
   kubectl apply -k apps/bookinfo/routing
   ```

### Check yourself

:::details Which Grafana dashboard would you open first for "the product page is slow"?
The Istio Service Dashboard for `productpage` (or the Mesh Dashboard to compare every service's latency first), then follow the slow service it calls.
:::

:::details What does Kiali show for an edge whose traffic is not mTLS?
No padlock on that edge when the Security display option is on. In a STRICT mesh you shouldn't see any between mesh workloads.
:::

:::details Why can't Kiali show calls between two pods outside the mesh?
Kiali draws only what mesh proxies reported to Prometheus. Pods outside the mesh have no proxy, so nothing records their traffic.
:::

:::details In step 5, why did Kiali's graph turn red but its Istio Config list stay clean?
The graph shows traffic health from metrics; the config list checks your Istio objects for mistakes. The failure was a missing workload, not a configuration error, so only the traffic view noticed.
:::

### Extra reading (optional, not needed to finish today)
- [Visualizing Your Mesh](https://istio.io/latest/docs/tasks/observability/kiali/), section "Generating a graph": a guided tour of Kiali's graph options.

Docs: kiali graf obs

## Day 3: Distributed tracing
Goal: Send traces from the waypoint and gateway to Jaeger, and follow one product page request through every service.

:::note
**Outside reading needed today: none.** The Jaeger settings are on this page. Step 1 asks you to compare one Service name with the Istio Jaeger task for your release only if your output differs from the page.
:::

### Learn (25 min)

#### The problem: averages hide the culprit
Grafana tells you "the product page p99 is 2 seconds". But one product page request touches four services. Which one is slow? Metrics are averages per service; they can't tell you what happened to *one particular request* as it hopped through the system. A **trace** can.

#### The parcel-tracking analogy
When you post a parcel, it gets a tracking number. Every depot it passes through scans it: "arrived 09:02, left 09:40". Afterwards you can see the whole journey and spot the depot where it sat for a day.
- The **trace ID** is the tracking number: one per incoming request.
- Each **span** is one depot scan: "this proxy handled this request from time A to time B".
- Spans have **parents**: the call from `productpage` to `reviews` is a child of the request to `productpage`. That parent link is how Jaeger draws the journey as a tree.

Where the analogy breaks down, and it's the important part: the depots here (the proxies) can only scan a parcel if the tracking number is still written on it. Your app is a depot worker who receives a parcel and then posts *new* parcels to other services. If the worker doesn't copy the tracking number onto the new parcels, the journey breaks into unrelated pieces.

#### Why the app must help
A proxy sees a request come into `productpage`, and later sees requests go out of `productpage` to `reviews`. It has no way to know the outgoing ones were *caused by* the incoming one; only the app knows that. So the app must **propagate** the trace headers: copy them from the request it received onto every request it makes. The headers are `traceparent` and `tracestate` (the W3C standard), or the older B3 set (`x-request-id`, `x-b3-traceid`, `x-b3-spanid`, `x-b3-parentspanid`, `x-b3-sampled`). Bookinfo's apps already do this. Your own apps must too, usually with an OpenTelemetry library. This is the one mesh feature that is not free of app changes.

#### Who makes spans in ambient mode
Only L7 proxies can make request spans: **waypoints** and **gateways**. ztunnel works at L4, doesn't see requests, and doesn't create spans. So, like request metrics yesterday, you only get spans for traffic that passes a waypoint or gateway.

#### Two pieces of configuration
1. **Where to send spans**: an *extension provider* in the mesh config, in your Helm values for istiod (`meshConfig.extensionProviders`). Here: "a provider called `jaeger`, using OpenTelemetry, sending to the Jaeger collector Service on port 4317".
2. **Whether, and how much, to trace**: a `Telemetry` resource that turns the provider on and sets the sampling percentage. The default sampling is 1%: one request in a hundred is traced, which keeps the load low in production. In a lab you raise it to 100% so every request shows up, then lower it again.

```yaml The two pieces, annotated
# 1. In istiod's Helm values: where spans go
meshConfig:
  enableTracing: true
  extensionProviders:
    - name: jaeger                         # your name for it; Telemetry refers to it
      opentelemetry:                       # the protocol (OTLP)
        service: jaeger-collector.istio-system.svc.cluster.local
        port: 4317                         # OTLP over gRPC
---
# 2. A Telemetry resource: turn it on, and how often
apiVersion: telemetry.istio.io/v1
kind: Telemetry
metadata: {name: mesh-default, namespace: istio-system}   # root namespace = whole mesh
spec:
  tracing:
    - providers: [{name: jaeger}]
      randomSamplingPercentage: 100        # lab only; 1 to 10 is more usual
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| Trace | The whole journey of one request through the services |
| Span | One step of that journey, with a start time and a duration |
| Trace context / headers | The tracking number the app must copy onto outgoing requests |
| Propagation | The app copying those headers |
| Sampling | Tracing only a percentage of requests |
| Extension provider | A named backend in mesh config (here, Jaeger) |
| OTLP | OpenTelemetry's protocol for sending spans, port 4317 for gRPC |

### Do

1. **Install Jaeger and find its collector Service.**
   ```bash
   cd ~/k8s-lab
   kubectl apply -f clusters/lab-kubeadm/istio/addons/jaeger.yaml
   kubectl -n istio-system rollout status deploy/jaeger
   kubectl -n istio-system get svc | grep -E 'jaeger|tracing|zipkin'
   ```
   You should see roughly:
   ```text Expected output, roughly
   jaeger-collector   ClusterIP   10.101.23.4    <none>   14268/TCP,14250/TCP,9411/TCP,4317/TCP,4318/TCP   20s
   tracing            ClusterIP   10.99.120.7    <none>   80/TCP,16685/TCP                                 20s
   zipkin             ClusterIP   10.104.8.66    <none>   9411/TCP                                         20s
   ```
   Note the collector's name and check that it lists `4317`. If your names differ, use yours in step 2 and check the Jaeger task in the Istio docs for your release.

2. **Add the provider to istiod's values and upgrade.** Open `clusters/lab-kubeadm/istio/istiod-values.yaml` and **add** the `meshConfig` block below to what's already there (keep `profile: ambient` and anything else from week 16):
   ```yaml clusters/lab-kubeadm/istio/istiod-values.yaml (add)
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
   helm list -n istio-system     # note the version in the CHART column
   V=1.32.1                      # the version you installed in week 16
   helm upgrade istiod istio/istiod -n istio-system --version $V -f istiod-values.yaml --wait
   kubectl -n istio-system get cm istio -o yaml | grep -A6 extensionProviders
   ```
   You should see `Release "istiod" has been upgraded. Happy Helming!`, then your provider inside the `istio` ConfigMap's mesh config. If the grep shows nothing, the values file didn't take effect: check the indentation (`meshConfig` at the top level, not under `profile`). If `helm upgrade` complains about the version, use exactly what `helm list` shows in the CHART column.

3. **Turn tracing on with Telemetry.** You already have `mesh-default` with access logs (created in week 16, file renamed in week 19). Add `tracing` to the same file rather than creating a second mesh-wide Telemetry (two would conflict):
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
   ```bash
   kubectl apply -f ~/k8s-lab/clusters/lab-kubeadm/istio/telemetry.yaml
   ```
   You should see `telemetry.telemetry.istio.io/mesh-default configured`.

4. **Restart the L7 proxies and find a trace.**
   ```bash
   kubectl rollout restart deploy/waypoint deploy/bookinfo-gateway-istio
   kubectl rollout status deploy/waypoint
   istioctl dashboard jaeger --browser=false &
   ```
   Your traffic loop from Day 1 should still be running. Open the printed address (`http://localhost:16686`). In the **Search** panel, pick a **Service** (the names come from the proxies; look for one containing `productpage` or `bookinfo-gateway`), click **Find Traces**, and open one. You should see a waterfall of roughly 6 to 10 spans: the gateway's span at the top, then `productpage`'s calls to `details` and `reviews`, and under `reviews` (for v2/v3) the call to `ratings`. Each bar's length is its duration. List the spans in `notes/week-20.md`. If no services appear after two minutes, check the waypoint restarted after step 2 and that the `jaeger` provider name matches in both files.

5. **Break it: hide two seconds somewhere.** Apply week 18's 2-second delay on `ratings`: week 18 Day 3 left it in `apps/bookinfo/routing/examples/ratings-fault.yaml` as a 2-second delay for everyone (`kubectl apply -f` that file). Then in Jaeger, set **Min Duration** to `1s` and search again. Open a slow trace. You should see one long bar on the call to `ratings` holding about two seconds, with its parents (`reviews`, `productpage`, the gateway) stretched around it. That's how a trace answers "which hop is slow?". Remove the fault afterwards with `kubectl delete virtualservice ratings`.

6. **Commit.**
   ```bash
   cd ~/k8s-lab
   git add clusters && git commit -m "feat: tracing to jaeger with telemetry api"
   ```
   100% sampling creates a lot of data; you'll lower it to 10% on Day 6.

### Check yourself

:::details Why must the application itself forward trace headers?
Only the app knows that an outgoing request was caused by a particular incoming one. The proxy sees them as unrelated. If the app doesn't copy the headers across, each hop starts a new, separate trace.
:::

:::details Which ambient components create spans, and which doesn't?
Waypoints and gateways (L7 Envoys) create spans. ztunnel works at L4 and doesn't.
:::

:::details What two pieces of configuration does tracing need, and where does each live?
An extension provider (where to send spans) in istiod's mesh config, from your Helm values, and a Telemetry resource (turn it on, sampling rate) in `istio-system` for the whole mesh.
:::

:::details The default sampling is 1%. Why might you not find a trace for a request that failed once?
With 1% sampling, 99 out of 100 requests aren't traced at all. A one-off failure is very likely among them. Metrics and access logs see every request; traces only see the sampled ones.
:::

### Extra reading (optional, not needed to finish today)
- [Jaeger](https://istio.io/latest/docs/tasks/observability/distributed-tracing/jaeger/): the official task, with the default sampling rate and how to search traces.

Docs: jaeger otel telref

## Day 4: The istioctl diagnostic commands
Goal: Learn what each `istioctl` diagnostic command shows, and what healthy output looks like, before you need it.

:::note
**Outside reading needed today: none.** Subcommand names can differ slightly between releases; if one below is rejected, run it with `--help` to see your version's names. That's built into the tool, not an outside read.
:::

### Learn (25 min)

#### The problem: the pictures say *where*, not *why*
Kiali shows a red edge. Grafana shows errors. Neither tells you *why*. To find out why, you have to ask the mesh itself: is my configuration valid? Did the proxy actually receive it? What exactly does the proxy believe about this service? `istioctl` has a command for each of those questions. Today you learn them **on a healthy mesh**, because you can only recognise "wrong" output if you've seen "right" output first.

#### The restaurant analogy
istiod is the head office that writes the menu and sends it to every restaurant (proxy). When a customer gets the wrong dish, you check three things in order:
1. **Is the menu itself wrong?** Read head office's master copy: `istioctl analyze`.
2. **Did this restaurant get the latest menu?** Phone round and ask which version each has: `istioctl proxy-status`.
3. **What exactly is on this restaurant's menu?** Go in and read the copy on the wall: `istioctl proxy-config` (for Envoys) or `istioctl ztunnel-config` (for ztunnel).

#### The commands, grouped by question

**Is my configuration valid?**
- `istioctl analyze` checks Istio and Gateway API objects for known mistakes (a route to a Service that doesn't exist, a subset with no pods, a namespace that's missing a label) and gives each a code such as `IST0101`. `-A` checks all namespaces. `-f file.yaml` checks files **before** you apply them, combined with what's already in the cluster.

**Is every proxy in sync with istiod?**
- `istioctl proxy-status` lists every Envoy connected to istiod (sidecars, gateways, waypoints) and, for each type of configuration, whether the proxy has the latest version: `SYNCED`, `NOT SENT` (nothing of that type to send, often fine), or `STALE` (istiod sent it, the proxy hasn't confirmed: a problem).

**What does one Envoy (waypoint, gateway, sidecar) hold?**
- `istioctl proxy-config <type> <pod or deploy/name>` where type is: `listeners` (which ports it accepts traffic on), `routes` (HTTP routing tables), `clusters` (possible destinations), `endpoints` (the actual pod IPs behind each cluster, and whether they're healthy), `secret` (its certificates), `log` (show or change its log level).

**What does ztunnel know?**
- `istioctl ztunnel-config workloads`: every pod ztunnel knows, and whether it's captured (`HBONE`) or not (`TCP`).
- `services`: Services and which waypoint, if any, serves each.
- `policies`: the L4 authorisation policies ztunnel enforces.
- `certificates`: the workload certificates ztunnel holds for the pods on its node.
- `connections`: open connections, in recent releases.
- `log`: show or change ztunnel's log level.

**Waypoints**
- `istioctl waypoint list` and `istioctl waypoint status`: which waypoints exist and whether they're ready.

**A summary for one pod**
- `istioctl x describe pod <pod>`: what applies to this pod (Service, routes, policies). `x` means experimental: output can change between releases, and ambient support may be partial.

```text Three layers, three questions
config objects in the API   →  istioctl analyze              "is it valid?"
istiod → proxies            →  istioctl proxy-status         "did they get it?"
inside one proxy            →  istioctl proxy-config / ztunnel-config   "what do they believe?"
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| xDS | The protocol istiod uses to send configuration to proxies |
| SYNCED / STALE | The proxy has confirmed the latest config / hasn't yet |
| Listener | A port and address an Envoy accepts traffic on |
| Endpoint | One real destination (pod IP and port) behind a cluster |
| Analyser code | A numbered message from `istioctl analyze`, such as `IST0101` |
| Log level | How much detail a proxy logs: `warning`, `info`, `debug`, `trace` |

### Do

1. **Run every command on the healthy mesh and keep samples.** Make sure the traffic loop is still running, then:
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
   Roughly what healthy looks like:
   ```text Expected output, roughly (shortened)
   ✔ No validation issues found when analyzing all namespaces.

   NAME                                      CLUSTER     CDS      LDS      EDS      RDS      ECDS   ISTIOD        VERSION
   bookinfo-gateway-istio-6c9....default     Kubernetes  SYNCED   SYNCED   SYNCED   SYNCED          istiod-7d4..  1.32.1
   waypoint-5f7....default                   Kubernetes  SYNCED   SYNCED   SYNCED   NOT SENT        istiod-7d4..  1.32.1

   NAMESPACE   POD NAME              ADDRESS       NODE      WAYPOINT   PROTOCOL
   default     details-v1-79d...     10.244.1.12   worker1   waypoint   HBONE
   default     productpage-v1-...    10.244.2.9    worker2   waypoint   HBONE
   outside     curl-5b5...           10.244.1.20   worker1   None       TCP
   ```
   How to read it: `analyze` is clean. Every proxy in `proxy-status` is `SYNCED` (or `NOT SENT` for config types it has no use for). In `workloads`, Bookinfo pods are `HBONE` (captured by ambient) with the waypoint named, and the `outside` client is `TCP` (not in the mesh). Copy one short healthy sample of each into `notes/mesh-runbook.md` under "Healthy output". Your columns may differ by release.

2. **Look inside the waypoint.**
   ```bash
   istioctl proxy-config routes deploy/waypoint | grep reviews
   istioctl proxy-config clusters deploy/waypoint | grep reviews
   istioctl proxy-config endpoints deploy/waypoint | grep reviews
   ```
   You should see a route for `reviews.default.svc.cluster.local:9080`, clusters for `reviews` and each `reviews-vN` Service, and endpoints with pod IPs and `HEALTHY`. Read the chain: route (which cluster) → cluster (a group) → endpoints (real pods). If an endpoint is missing or `UNHEALTHY`, the problem is the pods, not the routing.

3. **Turn up the log level for a moment, then put it back.**
   ```bash
   istioctl proxy-config log deploy/waypoint --level debug
   kubectl logs deploy/waypoint --tail 20
   istioctl proxy-config log deploy/waypoint --level warning
   istioctl ztunnel-config log
   kubectl -n istio-system logs ds/ztunnel --tail 20
   ```
   You should see the waypoint log become much noisier at `debug` (lots of lines per request), then quiet again. Never leave `debug` on: it costs CPU and fills disks. `ztunnel-config log` lists ztunnel's current levels. The ztunnel log lines show each connection with `src.identity` and `dst.identity` (SPIFFE IDs), which is how you'll spot identity problems.

4. **Check files before you apply them.**
   ```bash
   for f in $(find apps/bookinfo -name '*.yaml' ! -name kustomization.yaml); do echo "== $f"; istioctl analyze -f "$f"; done
   ```
   You should see `No validation issues found` for most files. A warning for a file that is fine on its own but depends on another (for example a policy naming a ServiceAccount from another file) is expected; anything else, fix or note.

5. **Break it: feed the analyser two mistakes.**
   ```bash
   kubectl apply -f - <<'EOF'
   apiVersion: gateway.networking.k8s.io/v1
   kind: HTTPRoute
   metadata: {name: reviewz-route, namespace: default}
   spec:
     parentRefs:
       - {group: "", kind: Service, name: reviewz, port: 9080}
     rules:
       - backendRefs:
           - {name: reviewz, port: 9080}
   ---
   apiVersion: networking.istio.io/v1
   kind: DestinationRule
   metadata: {name: ratings-bad-subset, namespace: default}
   spec:
     host: ratings
     subsets:
       - {name: v9, labels: {version: v9}}
   EOF
   istioctl analyze -n default
   kubectl get httproute reviewz-route -o jsonpath='{.status}' ; echo
   ```
   You should see something like `Warning [IST0173] (DestinationRule default/ratings-bad-subset) The Subset v9 defined in the DestinationRule does not select any pods.` Whether `analyze` also reports the HTTPRoute depends on the release; the route's own `status` is the other place to look: a condition such as `ResolvedRefs: False` with reason `BackendNotFound`, or no accepted parent at all. Write down every code and condition you got. Clean up:
   ```bash
   kubectl delete httproute reviewz-route; kubectl delete destinationrule ratings-bad-subset
   ```

6. **Build your question table and commit.** In `notes/mesh-runbook.md`, add a table with two columns, "I want to know..." and "command", with at least ten rows (for example "is this pod in the mesh?" → `istioctl ztunnel-config workloads | grep <pod>`).
   ```bash
   git add notes && git commit -m "notes: istioctl diagnostics"
   ```

### Check yourself

:::details What does `STALE` in `istioctl proxy-status` tell you, and what would you check next?
istiod sent configuration that the proxy hasn't acknowledged, so the proxy may be running old config. Check the proxy's logs for rejected config, then istiod's logs and `istioctl analyze` for the object you changed:
```bash
kubectl -n istio-system logs deploy/istiod
istioctl analyze -A
```
:::

:::details Which command shows whether ztunnel thinks a pod is captured by the mesh?
`istioctl ztunnel-config workloads`: `HBONE` means captured by ambient, `TCP` means not.
:::

:::details How do you see the endpoints a waypoint will send `reviews` traffic to?
`istioctl proxy-config endpoints deploy/waypoint | grep reviews`.
:::

:::details Why learn these on a healthy mesh first?
So you know what normal output looks like. Under pressure, the fastest diagnosis is spotting the one line that differs from normal.
:::

### Extra reading (optional, not needed to finish today)
- [Troubleshoot connectivity issues with ztunnel](https://istio.io/latest/docs/ambient/usage/troubleshoot-ztunnel/): healthy ztunnel state and logs, using today's commands.
- [Debugging Envoy and istiod](https://istio.io/latest/docs/ops/diagnostic-tools/proxy-cmd/): more about `proxy-status` and `proxy-config`.

Docs: analyze proxycmd ambdebug wpdebug

## Day 5: Find the problem
Goal: Diagnose three faults using only telemetry and `istioctl`, before reading the answer.

:::note
**Outside reading needed today: none.** The response flags you need are explained below.
:::

### Learn (20 min)

#### The problem: guessing is slow
When something breaks, the temptation is to open the YAML you suspect and stare at it. That works when you already know where the fault is. When you don't, it's slow, because you're guessing. Today you practise the opposite: start from the **symptom**, and let the tools narrow it down, layer by layer.

#### The doctor analogy
A good doctor doesn't start by guessing a disease. They take your temperature, listen to your chest, order a blood test, each one ruling out a group of causes, in an order that makes sense. Mesh diagnosis is the same: a fixed order of checks, each ruling out one layer.

#### A diagnostic order that works
1. **Where?** Kiali graph or Grafana: which edge or service is red? Which response codes?
2. **Is the workload in the mesh?** `istioctl ztunnel-config workloads` (ambient), `istioctl proxy-status` (Envoys). A pod that dropped out of the mesh breaks policies and routes silently.
3. **Is the configuration valid?** `istioctl analyze -A`.
4. **Did the proxy receive it, and what does it believe?** `istioctl proxy-config routes|clusters|endpoints` on the waypoint or gateway; `ztunnel-config services|policies`.
5. **What do the failing requests say?** The access log of the proxy that handled them: status code plus **response flag**.
6. **Is it Kubernetes, not Istio?** Services, ports, endpoints, labels: `kubectl get svc,endpointslices`. The mesh shows the symptom, but the cause is often plain Kubernetes.

Each tool is best at one thing: Kiali for "where", metrics for "how much", traces for "which hop is slow", `istioctl` and access logs for "why".

#### Response flags: Envoy's diagnosis in two letters
When an Envoy (waypoint, gateway or sidecar) can't complete a request normally, it writes a flag in the access log, next to the status code. These are the ones that cover most problems:

| Flag | Meaning | Usual cause |
|---|---|---|
| `UH` | No healthy upstream | No pods behind the Service, or all ejected by outlier detection |
| `UF` | Upstream connection failure | Nothing listening on that port, or the connection refused |
| `UO` | Upstream overflow | The circuit breaker's connection pool limit was hit |
| `URX` | Retry limit exceeded | Every retry failed |
| `UT` | Upstream timeout | The route's timeout fired |
| `NR` | No route | No route matched this host or path |
| `NC` | No cluster | The route points at a destination that doesn't exist |
| `DI` / `FI` | Delay / fault injected | Your own fault injection |

An access log line, annotated:

```text A waypoint access log line, roughly
[2026-12-17T14:03:11.201Z] "GET /details/0 HTTP/1.1" 503 UO upstream_reset_before_response_started{overflow} - "-" 0 81 0 - ... outbound|9080||details.default.svc.cluster.local ...
                                                      │   │  └ longer reason
                                                      │   └ response flag: overflow (circuit breaker)
                                                      └ status code the client got
```

A 503 alone tells you almost nothing; the flag beside it usually tells you which part of Envoy decided to fail it.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Symptom | What the user sees (an error page, slowness) |
| Response flag | Envoy's short code for why a request ended the way it did |
| Outlier detection | Envoy ejecting a pod that returns errors, for a while |
| Connection pool | Envoy's limits on connections and queued requests to a destination |

### Do
For each fault: run the setup, then diagnose with the tools from this week. **Write your diagnosis in `notes/week-20.md` before you open the answer.** Time yourself. Use only Kiali, Grafana, Prometheus, access logs and `istioctl`; don't read the manifest that caused it until you have a theory.

1. **Fault A, setup.** Paste this, then run the load:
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
   kubectl exec deploy/fortio-deploy -c fortio -- /usr/bin/fortio load -c 5 -qps 0 -n 200 -quiet http://details:9080/details/0 2>&1 | grep 'Code '
   ```
   Symptom: fortio reports a share of `Code 503`, and the product page's book details sometimes fail. Find the cause. A good first command is the waypoint's access log:
   ```bash
   kubectl logs deploy/waypoint --tail 30 | grep details
   ```

2. **Fault B, setup.**
   ```bash
   kubectl label ns default istio.io/use-waypoint=waypont --overwrite
   ```
   Symptom: run `drills/istio/split.sh`. Does week 18's canary still split traffic? Find out why not.

3. **Fault C, setup.**
   ```bash
   kubectl patch svc ratings --type=json -p '[{"op":"replace","path":"/spec/ports/0/targetPort","value":9081}]'
   ```
   Symptom: the product page says "Ratings service is currently unavailable" for `v2` and `v3`. Find the cause.

4. **Clear all three** using the fixes in the answers, then confirm a clean state:
   ```bash
   istioctl analyze -A
   drills/istio/split.sh
   ```
   `analyze` should report no issues, `split.sh` should show your canary split, and Kiali's graph should be green after a couple of minutes.

:::details Fault A: answer
The DestinationRule allows only one queued request and one request per connection. fortio sends five at once, so requests overflow the connection pool and the waypoint answers 503 itself, without even calling `details`. The waypoint's access log shows `503 UO` (overflow). The aggressive outlier detection can make it worse: if `details` returns a single 5xx, its only pod is ejected for three minutes, and you then see `503 UH` (no healthy upstream). Evidence: fortio's code counts, Kiali's red edge to `details`, the waypoint log, and the waypoint's clusters and endpoints (an ejected endpoint shows as unhealthy):
```bash
kubectl logs deploy/waypoint --tail 30
istioctl proxy-config clusters deploy/waypoint | grep details
istioctl proxy-config endpoints deploy/waypoint | grep details
```
Fix: the setup replaced the `details` rule that week 18's `destination-rule-all.yaml` created, so put that one back from git:
```bash
kubectl apply -k apps/bookinfo/routing
```
:::

:::details Fault B: answer
The namespace now says its waypoint is called `waypont`, which doesn't exist. Traffic to services in `default` no longer reaches the real waypoint, so nothing applies the HTTPRoute and the canary stops (`split.sh` shows an even spread, or failures). What happens to the requests themselves depends on the release: they may flow at L4 without routing, or fail because the named waypoint can't be found. Evidence: ztunnel's services and workloads views show `waypont` (or no waypoint) against the services; `istioctl analyze` may warn about a missing waypoint; and `istio_requests_total` from the real waypoint stops increasing.
```bash
istioctl ztunnel-config services | grep default
istioctl ztunnel-config workloads | grep default
```
Fix:
```bash
kubectl label ns default istio.io/use-waypoint=waypoint --overwrite
```
:::

:::details Fault C: answer
The `ratings` Service now forwards to port 9081 on the pods, where nothing listens. The waypoint's access log shows failures to `ratings` with a connection flag (`UF`, or a reset), and Kiali shows a red `reviews` → `ratings` edge. `istioctl analyze` probably says nothing, because no Istio object is wrong: this is a Kubernetes mistake. The cause is in the Service and its EndpointSlices (port 9081):
```bash
kubectl get svc ratings -o yaml
kubectl get endpointslices -l kubernetes.io/service-name=ratings
```
Fix, or re-apply Bookinfo from git:
```bash
kubectl patch svc ratings --type=json -p '[{"op":"replace","path":"/spec/ports/0/targetPort","value":9080}]'
```
:::

### Check yourself

:::details Which fault did telemetry find fastest, and which needed istioctl?
Your own answer. Typically fault A shows up fast in fortio and the access log (`UO`); fault C shows up fast in Kiali but needs `kubectl` for the cause; fault B needs `istioctl ztunnel-config` or the namespace labels, because the symptom (no split) looks like a routing problem.
:::

:::details What response flag pointed you at the cause of fault A?
`UO`, upstream overflow: the connection pool limits in the DestinationRule. Later `UH` if outlier detection ejected the pod.
:::

:::details Why might `istioctl analyze` miss fault C?
It checks Istio and Gateway API configuration. A wrong `targetPort` on a Service is valid Kubernetes, so there's nothing for it to flag.
:::

:::details What's the first command you'd run if a user said "the site is broken" and nothing else?
A good answer: open Kiali's graph or run the first query from Day 1 (requests by service and response code) to find *where*, before touching any YAML.
:::

### Extra reading (optional, not needed to finish today)
- [Envoy access logs in Istio](https://istio.io/latest/docs/tasks/observability/logs/access-log/): the access log format and the full list of response flags.

Docs: analyze accesslog ambdebug

## Day 6 (weekend): Observability in git, and a runbook
Goal: Make the observability setup rebuildable from the repo and finish a runbook you'd trust at 2am. Allow about 3 hours.

:::note
**Outside reading needed today: none.**
:::

### Learn (15 min)

#### Everything you did this week is configuration
Addon manifests, a block of Helm values, one Telemetry resource. If those live only in the cluster, then the day you rebuild lab-kubeadm (and you will, in later phases) you lose the whole observability stack and have to remember how you made it. So today the setup goes into the repo in a form one script can apply, and you prove it by deleting and rebuilding.

A small Kustomize file is the neatest way to group the four addons:

```yaml clusters/lab-kubeadm/istio/addons/kustomization.yaml, annotated
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:            # applied together with: kubectl apply -k .../addons
  - prometheus.yaml   # first: Kiali and Grafana read from it
  - grafana.yaml
  - kiali.yaml
  - jaeger.yaml
```

The order in the list doesn't control start-up order; Kubernetes starts everything and the pods retry until Prometheus answers. The comment is there to remind *you* which one the others depend on.

#### Sampling in a lab versus anywhere else
100% sampling made every request appear in Jaeger, which was perfect for learning, but it means every request creates spans that must be sent and stored. 10% still gives plenty of traces in a lab with a traffic loop. In production, 1% or less is common.

#### What makes a runbook useful
A runbook is a set of notes you follow when something's wrong and you're tired. It's only useful if each entry is concrete:
- **The symptom**, in the words a user would use ("product page shows ratings unavailable").
- **The commands, in order**, copy-pasteable.
- **What good output looks like** and **what bad output looks like**, so you can tell which you have.
- **The usual fix**.

A runbook entry that says "check the waypoint" is useless at 2am. One that says "`istioctl waypoint status -n default`: good = `waypoint ... Programmed True`; bad = not found or not programmed → re-apply `apps/bookinfo/base/waypoint.yaml`" is what you want.

#### When the tools themselves break
If Prometheus stops, Kiali shows an empty graph and Grafana shows "No data". That looks exactly like "the mesh has no traffic", but the mesh is fine; you've lost your eyes, not your app. A runbook should say: if every graph is empty at once, check the observability stack first.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Runbook | Step-by-step notes for diagnosing and fixing known problems |
| Sampling rate | The share of requests that get traced |
| Rebuild test | Deleting something and recreating it from git to prove the repo is complete |

### Do

1. **Put the addons and Telemetry under one script.** Add the `kustomization.yaml` above to `clusters/lab-kubeadm/istio/addons/`. Then add these lines to the end of `clusters/lab-kubeadm/istio/install.sh` (after the Helm releases, which must exist first):
   ```bash
   kubectl apply -f "$(dirname "$0")/telemetry.yaml"
   kubectl apply -k "$(dirname "$0")/addons"
   for d in prometheus grafana kiali jaeger; do kubectl -n istio-system rollout status deploy/$d; done
   ```
   `$(dirname "$0")` means "the folder this script is in", so the script works from any directory. Check the kustomization builds:
   ```bash
   cd ~/k8s-lab
   kubectl kustomize clusters/lab-kubeadm/istio/addons | grep -c '^kind:'
   ```
   It should print a number in the dozens.

2. **Prove it: delete and rebuild.**
   ```bash
   kubectl delete -k clusters/lab-kubeadm/istio/addons
   kubectl -n istio-system get deploy
   clusters/lab-kubeadm/istio/install.sh
   ```
   After the delete you should see only `istiod` (and no prometheus, grafana, kiali or jaeger). `install.sh` re-runs the Helm releases (they report `upgraded` or no change, depending on how your week 16 script calls Helm) and then recreates the addons. Open Kiali, Grafana and Jaeger again: they should work with no manual step. Grafana dashboards and Jaeger traces from before are gone, because the addons keep data in memory only; that's expected.

3. **Lower sampling to 10%.** Change `randomSamplingPercentage: 100` to `10` in `clusters/lab-kubeadm/istio/telemetry.yaml`, apply it, and commit:
   ```bash
   kubectl apply -f clusters/lab-kubeadm/istio/telemetry.yaml
   git add clusters && git commit -m "feat: observability addons in kustomize, tracing at 10%"
   ```

4. **Finish the runbook.** `notes/mesh-runbook.md` gets these sections, each with symptom, commands in order, good versus bad output, and the usual fix:
   - pod not in the mesh
   - request denied (403 versus reset)
   - route not applied (canary does nothing)
   - slow requests
   - connection refused or reset
   - control plane unhealthy
   - every dashboard empty (observability broken, not the mesh)

   An example of one entry, to copy the shape:
   ```text notes/mesh-runbook.md (one entry)
   ## Route not applied
   Symptom: canary weights ignored; split.sh shows an even spread.
   1. istioctl ztunnel-config services | grep <svc>     good: WAYPOINT column = waypoint   bad: None or wrong name
   2. istioctl waypoint status -n <ns>                  good: Programmed               bad: missing
   3. kubectl get httproute <name> -o yaml | grep -A3 conditions   good: Accepted True, ResolvedRefs True
   4. istioctl proxy-config routes deploy/waypoint | grep <svc>   good: route present with weights
   Usual fix: fix the use-waypoint label or the route's parentRefs; re-apply from git.
   ```

5. **Write `notes/week-20.md`, then commit, push, open a pull request and merge.**
   ```bash
   git add . && git commit -m "notes: week 20 observability" && git push -u origin phase-05/week-20-observability
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

6. **Break it: blind the dashboards.** Delete the Prometheus Service by hand and look at Kiali and Grafana:
   ```bash
   kubectl -n istio-system delete svc prometheus
   ```
   You should see Kiali's graph go empty with an error message about Prometheus, and Grafana panels show "No data", while the product page still works through the gateway. Note which runbook section this belongs to. Restore it from git:
   ```bash
   kubectl apply -k clusters/lab-kubeadm/istio/addons
   ```

### Check yourself

:::details Could you rebuild Prometheus, Grafana, Kiali, Jaeger and tracing from the repo with one script?
After step 2 you should be able to say yes: `install.sh` applies the Helm releases (with the tracing provider in the values), the Telemetry file and the addons.
:::

:::details Which runbook section would have solved each of Day 5's faults?
Fault A (circuit breaker): "connection refused or reset" or "request denied", via the access log flag `UO`. Fault B (wrong waypoint name): "route not applied". Fault C (wrong targetPort): "connection refused or reset".
:::

:::details What would you change in the addons before using them anywhere other than a lab?
Persistent storage for Prometheus and Jaeger, more than one replica, login and access control for Grafana and Kiali, resource limits, retention settings, and a production-grade install (for example the projects' own Helm charts or operators) rather than Istio's sample manifests.
:::

:::details Every dashboard is empty at once. What's your first check?
The observability stack itself: is Prometheus running and does its Service exist? The mesh is probably fine; confirm with one `curl`.
```bash
kubectl -n istio-system get deploy,svc prometheus
```
:::

Docs: obs kiali analyze

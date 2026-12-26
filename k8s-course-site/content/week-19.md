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
So far you have used Istio's ambient mode: one shared proxy per node (ztunnel) plus a waypoint where you need HTTP features. This week you meet the older, still very common way of running a mesh: **sidecar mode**, where every pod gets its own private proxy. You will run the two side by side, repeat the week 17 and 18 labs in sidecar mode, put numbers on what each costs, and then move a namespace from one mode to the other.

The `istiod` you installed in week 16 already contains the piece that adds sidecars, so both modes can run in the same mesh at once. The sidecar copy of Bookinfo lives in a new namespace, `bookinfo-sc`; the ambient copy in `default` stays as it is. Every day has the same shape as before: **Learn** (read it first), **Do** (steps, with what you should see), then **Check yourself**. This page was written for Istio 1.32. Where behaviour depends on the exact release, the text says so: check it against your own cluster rather than trusting the page.

### This week's git habit
- Work on the branch `phase-05/week-19-sidecar`, created on Day 1.
- Each day ends with a commit, for example `feat: bookinfo with sidecars`.
- Sidecar-mode manifests go under `apps/bookinfo-sc/`; notes go in `notes/week-19.md` and `notes/sidecar-vs-ambient.md`.
- Day 6 ends with a push, a pull request and a merge.

### What you'll have by Sunday
- Bookinfo in `bookinfo-sc` with sidecars, its own Gateway, and the week 17 and 18 policies and routes rewritten for sidecar mode.
- `notes/sidecar-vs-ambient.md`: a table of measured differences (memory, restarts, where policy runs, what each API supports).
- The same namespace migrated to ambient, with the migration steps in `notes/week-19.md`.

## Day 1: Sidecar injection
Goal: Deploy Bookinfo with sidecars, see how injection works, and break it by deploying in the wrong order.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The link at the bottom is optional extra reading.
:::

### Learn (25 min)

#### The problem sidecars solve
A mesh promises every service encryption, identity, retries and routing without changing the app's code. Something has to sit in the path of every connection to do that work. Ambient mode puts that "something" in shared places: one ztunnel per node, and a waypoint per namespace when you need HTTP features. Sidecar mode puts it **inside every pod**.

#### The bodyguard analogy
Think of your pods as famous people walking around a city.
- **Ambient mode** is a security company with one guard post on each street (ztunnel per node), plus a few specialist checkpoints (waypoints) that open bags and read letters. People walk around normally; the posts handle them.
- **Sidecar mode** gives every single person their own bodyguard who walks beside them all day. The bodyguard opens every letter going in or out, checks every visitor's ID, and decides which route to take. Very thorough, and the person needs no outside help, but you pay a salary for every bodyguard, even for people who rarely go out.

Where the analogy breaks down: a bodyguard can be added to someone already walking around. A sidecar cannot. It has to be there from the moment the pod is created, which is the most important fact for today.

#### How a sidecar gets into the pod
You never write the sidecar into your manifests. Istio adds it for you, at the moment a pod is created, using a Kubernetes feature called a **mutating admission webhook**. Here is the sequence:

```text Pod creation with injection
you / a ReplicaSet           API server                       istiod
      │  "create this pod"      │                                │
      │ ──────────────────────▶ │                                │
      │                         │ namespace labelled for         │
      │                         │ injection? yes: send the pod   │
      │                         │ spec to the webhook ─────────▶ │
      │                         │                                │ adds container
      │                         │ ◀──────── modified pod spec ── │ "istio-proxy"
      │                         │ stores the modified pod;       │
      │                         │ scheduler and kubelet run it   │
```

The API server only asks the webhook about pods that are **being created**. That is why labelling a namespace does nothing to pods that already run: nobody re-creates them, so nobody asks the webhook. You restart them (which creates new pods) and the new pods get the sidecar.

The webhook decides whether to inject by looking at labels:
- On the namespace: `istio-injection=enabled` (or `istio.io/rev=<revision>`, which you will meet in week 21).
- On the pod itself: `sidecar.istio.io/inject: "false"` opts one pod out, `"true"` opts one in.

#### What gets added
The added proxy container is called `istio-proxy` and runs **Envoy**, the same proxy software that runs in your waypoint and gateway. Envoy only helps if the pod's traffic actually goes through it, so the pod's network also has to be rewired: firewall rules (iptables) inside the pod send every outgoing and incoming connection to Envoy first. Two things can set up that rewiring:
- an **init container** called `istio-init`, which runs before the app and needs extra Linux privileges (`NET_ADMIN`), or
- the **Istio CNI node agent**, which you installed in week 16 for ambient. When it does the work, the pod gets a small `istio-validation` init container instead, which only checks the rules are in place.

Which one you get depends on how istiod is configured, so today you look rather than assume.

There is one more twist. Kubernetes now has **native sidecar containers**: an init container with `restartPolicy: Always` that starts before the app and keeps running beside it. Recent Istio releases inject `istio-proxy` this way, which fixes two old annoyances: the app starting before its proxy is ready, and Jobs that never finish because the proxy never exits. If your pod lists `istio-proxy` under `initContainers`, you have native sidecars; if it is under `containers`, you have the classic kind. Check, don't assume.

```yaml What the webhook adds to a pod (shortened, roughly)
spec:
  initContainers:
    - name: istio-validation       # or istio-init, if CNI is not doing the rewiring
    - name: istio-proxy            # native sidecar: starts first, keeps running
      image: docker.io/istio/proxyv2:1.32.x   # Envoy plus Istio's agent
      restartPolicy: Always        # this line is what makes it a "native" sidecar
      resources:
        requests: {cpu: 100m, memory: 128Mi}  # the default request; your values may differ
  containers:
    - name: ratings                # your app, unchanged
```

#### Words you just met

| Word | Plain meaning |
|---|---|
| Sidecar | An extra container in your pod that handles its network traffic |
| Envoy | The proxy program inside every sidecar, waypoint and gateway |
| Mutating admission webhook | A call the API server makes to another program, which may change an object before it is stored |
| Injection | Istio's webhook adding `istio-proxy` to a new pod |
| `istio-init` / `istio-validation` | Init containers that set up, or only check, the traffic redirection |
| Native sidecar | An init container with `restartPolicy: Always`: starts first, runs beside the app, stops last |

### Do
You need the Istio release folder from week 16 (`~/istio-1.32.*`) and the `lab-kubeadm` context.

1. **Start the branch and create the namespace with the injection label.**
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-05/week-19-sidecar
   kubectl create namespace bookinfo-sc
   kubectl label namespace bookinfo-sc istio-injection=enabled
   kubectl get namespace bookinfo-sc --show-labels
   kubectl get mutatingwebhookconfigurations
   ```
   You should see something like:
   ```text Expected output, roughly
   NAME          STATUS   AGE   LABELS
   bookinfo-sc   Active   5s    istio-injection=enabled,kubernetes.io/metadata.name=bookinfo-sc

   NAME                         WEBHOOKS   AGE
   istio-revision-tag-default   4          30d
   istio-sidecar-injector       4          30d
   ```
   How to read it: the webhook objects are istiod telling the API server "send me new pods". The exact names and the number of webhooks may differ in your release. If the list is empty, istiod has no injector registered and nothing below will get a sidecar. Check istiod is running first:
   ```bash
   kubectl -n istio-system get pods
   ```

2. **Deploy Bookinfo, the per-version Services, a test client and a Gateway.**
   ```bash
   cd ~/istio-1.32.*
   kubectl -n bookinfo-sc apply -f samples/bookinfo/platform/kube/bookinfo.yaml
   kubectl -n bookinfo-sc apply -f samples/bookinfo/platform/kube/bookinfo-versions.yaml
   kubectl -n bookinfo-sc apply -f samples/curl/curl.yaml
   kubectl -n bookinfo-sc apply -f samples/bookinfo/gateway-api/bookinfo-gateway.yaml
   kubectl -n bookinfo-sc get pods
   kubectl -n bookinfo-sc get gateway
   ```
   You should see every app pod with `2/2` in READY (the app plus `istio-proxy`), after up to a minute of `Init` and `PodInitializing`:
   ```text Expected output, roughly
   NAME                              READY   STATUS    RESTARTS   AGE
   bookinfo-gateway-istio-6c9...     1/1     Running   0          40s
   curl-5b5...                       2/2     Running   0          45s
   details-v1-79d...                 2/2     Running   0          50s
   productpage-v1-6c8...             2/2     Running   0          50s
   ratings-v1-5d8...                 2/2     Running   0          50s
   reviews-v1-7f9...                 2/2     Running   0          50s
   ...
   NAME               CLASS   ADDRESS           PROGRAMMED   AGE
   bookinfo-gateway   istio   192.168.122.201   True         40s
   ```
   The gateway pod shows `1/1` because it *is* an Envoy; it doesn't need a second one. The Gateway gets a second MetalLB address (here `.201`; `default`'s gateway already has one). If app pods show `1/1`, the label was missing when they were created: check step 1, then create the pods again:
   ```bash
   kubectl -n bookinfo-sc rollout restart deploy
   ```

3. **Look at what the webhook added.**
   ```bash
   P=$(kubectl -n bookinfo-sc get pod -l app=ratings -o name)
   kubectl -n bookinfo-sc get $P -o jsonpath='{.spec.initContainers[*].name}{"\n"}{.spec.containers[*].name}{"\n"}'
   kubectl -n bookinfo-sc get $P -o yaml | grep -A12 'name: istio-proxy' | grep -E 'image:|restartPolicy|cpu|memory'
   istioctl proxy-status
   ```
   You should see roughly:
   ```text Expected output, roughly
   istio-validation istio-proxy
   ratings
       image: docker.io/istio/proxyv2:1.32.1
       restartPolicy: Always
           cpu: 100m
           memory: 128Mi
   NAME                                          CLUSTER      ...  ISTIOD                 VERSION
   bookinfo-gateway-istio-6c9....bookinfo-sc     Kubernetes   ...  istiod-7d4...          1.32.1
   details-v1-79d....bookinfo-sc                 Kubernetes   ...  istiod-7d4...          1.32.1
   ...
   waypoint-5f7....default                       Kubernetes   ...  istiod-7d4...          1.32.1
   ```
   How to read it: the first line is the init containers, the second the normal containers. `istio-validation` means the CNI agent does the rewiring; `istio-init` would mean the init container does it. `istio-proxy` in the init list with `restartPolicy: Always` means native sidecars. Write down which you have in `notes/week-19.md`. `proxy-status` lists every Envoy connected to istiod: now every Bookinfo pod in `bookinfo-sc` appears, while the ambient pods in `default` do not (only `default`'s waypoint and gateway do, and in some releases the ztunnel pods too).

4. **Use the app through the new Gateway.**
   ```bash
   GW=$(kubectl -n bookinfo-sc get gateway bookinfo-gateway -o jsonpath='{.status.addresses[0].value}')
   curl -s http://$GW/productpage | grep -o '<title>.*</title>'
   ```
   You should see `<title>Simple Bookstore App</title>`. An empty result with a timeout means the address isn't reachable from where you run `curl`: run it on the host, which sits on the libvirt network.

5. **Break it: label the namespace too late.**
   ```bash
   kubectl create namespace sc-late
   kubectl -n sc-late apply -f ~/istio-1.32.*/samples/httpbin/httpbin.yaml
   kubectl -n sc-late rollout status deploy/httpbin
   kubectl label namespace sc-late istio-injection=enabled
   kubectl -n sc-late get pods
   ```
   You should see `httpbin-...   1/1   Running`: no sidecar, even though the label is now there. The pod was created before the label, so the webhook was never asked. Fix it by creating new pods:
   ```bash
   kubectl -n sc-late rollout restart deploy/httpbin
   kubectl -n sc-late rollout status deploy/httpbin
   kubectl -n sc-late get pods
   ```
   Now it shows `2/2`. This is the single most common sidecar mistake; write it in `notes/mistakes.md`. Clean up:
   ```bash
   kubectl delete namespace sc-late
   ```

6. **Opt one pod out.** Add the opt-out label to the `curl` pod template:
   ```bash
   kubectl -n bookinfo-sc patch deploy curl -p '{"spec":{"template":{"metadata":{"labels":{"sidecar.istio.io/inject":"false"}}}}}'
   kubectl -n bookinfo-sc get pods -l app=curl
   ```
   Changing the template makes a rollout, so a new `curl` pod appears with `1/1`: the pod label beat the namespace label. Undo it: in a patch, setting a key to `null` deletes it.
   ```bash
   kubectl -n bookinfo-sc patch deploy curl -p '{"spec":{"template":{"metadata":{"labels":{"sidecar.istio.io/inject":null}}}}}'
   kubectl -n bookinfo-sc get pods -l app=curl
   ```
   You should see a new pod back at `2/2` (the old one shows `Terminating` for a few seconds).

7. **Save it in git and commit.** Copy the sample files you used into `apps/bookinfo-sc/`, add a namespace file and a `kustomization.yaml` (reference below), and check that Kustomize builds it:
   ```bash
   cd ~/k8s-lab && mkdir -p apps/bookinfo-sc
   cp ~/istio-1.32.*/samples/bookinfo/platform/kube/{bookinfo,bookinfo-versions}.yaml apps/bookinfo-sc/
   cp ~/istio-1.32.*/samples/curl/curl.yaml apps/bookinfo-sc/
   cp ~/istio-1.32.*/samples/bookinfo/gateway-api/bookinfo-gateway.yaml apps/bookinfo-sc/
   ```
   Now write `namespace.yaml` and `kustomization.yaml` in that folder, then build, apply and commit:
   ```bash
   kubectl kustomize apps/bookinfo-sc | grep -c '^kind:'
   kubectl apply -k apps/bookinfo-sc
   git add apps/bookinfo-sc && git commit -m "feat: bookinfo with sidecars"
   ```
   The count is the number of objects (about 20). `apply -k` should report everything `unchanged` or `configured`, never `created`, because it is all running already.

:::details Stuck? Reference solution (write yours first)
```yaml apps/bookinfo-sc/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: bookinfo-sc         # puts every object below into bookinfo-sc
resources:
  - namespace.yaml
  - bookinfo.yaml              # copied from samples/bookinfo/platform/kube/
  - bookinfo-versions.yaml
  - curl.yaml                  # copied from samples/curl/
  - bookinfo-gateway.yaml      # copied from samples/bookinfo/gateway-api/
```
```yaml apps/bookinfo-sc/namespace.yaml
apiVersion: v1
kind: Namespace
metadata:
  name: bookinfo-sc
  labels:
    istio-injection: enabled   # the label must be in git, or a rebuild has no sidecars
```
:::

### Check yourself

:::details Why does adding the injection label to a namespace not change pods that are already running?
Injection happens in a mutating webhook that the API server calls only when a pod is created. Running pods are never sent to it. You have to create new pods (for example `kubectl rollout restart`) for them to get a sidecar.
:::

:::details What sets up traffic redirection in your sidecar pods, and how did you tell?
Look at the init containers. `istio-validation` means the Istio CNI node agent set up the redirection and the init container only checks it; `istio-init` means the init container set it up itself, with extra privileges.
:::

:::details How can you tell from a pod spec whether you have native sidecars?
`istio-proxy` is listed under `initContainers` with `restartPolicy: Always`. Classic sidecars are listed under `containers`.
:::

:::details What does `istioctl proxy-status` list in sidecar mode that it doesn't list for ambient pods?
Every sidecar pod, because each has its own Envoy connected to istiod. Ambient pods have no Envoy of their own; only their waypoints and gateways (and, in some releases, ztunnel) appear.
:::

:::details The `curl` pod got the label `sidecar.istio.io/inject: "false"` in a namespace with `istio-injection=enabled`. Which wins?
The pod label. It is the way to exclude a single workload from a namespace that is otherwise injected.
:::

### Extra reading (optional, not needed to finish today)
- [Installing the Sidecar](https://istio.io/latest/docs/setup/additional-setup/sidecar-injection/), section "Automatic sidecar injection": the official description of the labels and how they combine.

Docs: side arch istiocni

## Day 2: Security with sidecars
Goal: Repeat the week 17 mTLS and authorisation labs in sidecar mode, and find out where each policy is enforced now.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The link at the bottom is optional.
:::

### Learn (25 min)

#### Same rules, different guard
The policy *objects* you wrote in week 17 (PeerAuthentication and AuthorizationPolicy) are the same in sidecar mode. What changes is **who enforces them**. In ambient mode you had two guards with different skills: ztunnel, which can only check ID cards (L4: who is calling, from which namespace, to which port), and the waypoint, which can also open the letter and read it (L7: HTTP method, path, headers). In sidecar mode each pod's own bodyguard does both jobs. Every sidecar is a full Envoy, so it can check IDs *and* read HTTP.

```text Where policy runs
                      L4 (identity, port)       L7 (method, path, headers)
ambient mode          ztunnel on the node       waypoint (if you deployed one)
sidecar mode          the destination pod's     the destination pod's
                      own sidecar               own sidecar
```

#### Identity and mTLS in sidecar mode
Each sidecar holds a certificate for its pod's ServiceAccount, issued by istiod, with a SPIFFE identity such as `spiffe://cluster.local/ns/bookinfo-sc/sa/bookinfo-reviews`. When `reviews` calls `ratings`, the `reviews` sidecar and the `ratings` sidecar do the mutual TLS handshake between themselves. Your app still sends plain HTTP to `localhost`; it never sees a certificate.

The mesh-wide `STRICT` PeerAuthentication you created in week 17 lives in the **root namespace** `istio-system`. A policy there applies to the whole mesh, both modes, so `bookinfo-sc` is already strict. A PeerAuthentication in a single namespace overrides the mesh-wide one for that namespace only. That's useful in a migration: you can loosen one namespace to `PERMISSIVE` (accept both mTLS and plaintext) while its clients catch up, without weakening the rest.

#### Selector versus targetRefs
An AuthorizationPolicy says which workloads it applies to in one of two ways:
- `selector` with labels: "the pods labelled `app: ratings`". In sidecar mode, the sidecar in each matching pod enforces the whole policy, L4 and L7 rules alike.
- `targetRefs` naming a Service or Gateway: "whatever proxy serves this Service". In ambient mode that means the waypoint.

So the L7 policies you wrote with `targetRefs` in week 17 must be rewritten with `selector` for sidecars. The reverse is true too: a selector-based policy with HTTP rules on an *ambient* pod lands on ztunnel, which cannot read HTTP, and an ALLOW rule it can't evaluate never matches. You'll need this on Day 5.

```yaml An L7 policy in sidecar mode, annotated
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: ratings
  namespace: bookinfo-sc
spec:
  selector:                    # sidecar mode: pick pods by label
    matchLabels: {app: ratings}  # the ratings pods' sidecars enforce this
  action: ALLOW                # once any ALLOW applies, anything not matched is denied
  rules:
    - from:
        - source:              # L4 part: who is calling (from their certificate)
            principals: ["cluster.local/ns/bookinfo-sc/sa/bookinfo-reviews"]
      to:
        - operation:           # L7 part: what they ask for; fine, a sidecar reads HTTP
            methods: ["GET"]
```

#### How a denial looks
A sidecar denial of an authorisation policy is an HTTP **403** with the body `RBAC: access denied`, because the sidecar understands HTTP and can answer politely. A plaintext caller refused by STRICT mTLS gets no HTTP answer at all: the connection is reset, and `curl` reports exit code 56 (in the matrix script that shows as `000`). Learn to tell the two apart: 403 means "I know who you are and the answer is no"; a reset means "I couldn't even establish who you are".

#### Words you just met

| Word | Plain meaning |
|---|---|
| Root namespace | `istio-system`; mesh-wide policies live here |
| PERMISSIVE | Accept both mTLS and plaintext; a migration setting |
| `selector` | Policy applies to pods with these labels; their sidecars enforce it |
| `targetRefs` | Policy applies to a Service or Gateway; in ambient, its waypoint enforces it |
| `RBAC: access denied` | The body of a 403 from an Envoy authorisation check |
| Access log | One line per request written by Envoy, with code and flags |

### Do

1. **Check mesh-wide access logs are on.** You'll need them to read denials. Week 16 Day 5 already created a Telemetry object called `mesh-default` in `istio-system`. Check it is still there, and rename its file, because week 20 adds tracing to this same object and the shorter name fits better:
   ```bash
   cd ~/k8s-lab
   kubectl -n istio-system get telemetry mesh-default
   git mv clusters/lab-kubeadm/istio/telemetry-access-logs.yaml clusters/lab-kubeadm/istio/telemetry.yaml
   ```
   You should see `mesh-default` listed. If it is missing (you rebuilt without it), apply the renamed file:
   ```bash
   kubectl apply -f clusters/lab-kubeadm/istio/telemetry.yaml
   ```
   Update any mention of the old file name in your README's "Rebuild Istio" section. For reference, the file holds:
   ```yaml clusters/lab-kubeadm/istio/telemetry.yaml
   apiVersion: telemetry.istio.io/v1
   kind: Telemetry
   metadata:
     name: mesh-default          # one per mesh; week 20 adds tracing to this same object
     namespace: istio-system     # root namespace = applies to every proxy
   spec:
     accessLogging:
       - providers:
           - name: envoy         # built-in provider: log to the proxy's stdout
   ```

2. **Show the workload certificate of the `reviews-v1` sidecar.**
   ```bash
   istioctl proxy-config secret deploy/reviews-v1 -n bookinfo-sc
   istioctl proxy-config secret deploy/reviews-v1 -n bookinfo-sc -o json | \
     jq -r '.dynamicActiveSecrets[0].secret.tlsCertificate.certificateChain.inlineBytes' | \
     base64 -d | openssl x509 -noout -subject -ext subjectAltName -dates
   ```
   You should see two secrets (`default`, the workload certificate, and `ROOTCA`), then something like:
   ```text Expected output, roughly
   subject=
   X509v3 Subject Alternative Name: critical
       URI:spiffe://cluster.local/ns/bookinfo-sc/sa/bookinfo-reviews
   notBefore=Dec 17 09:12:03 2026 GMT
   notAfter=Dec 18 09:14:03 2026 GMT
   ```
   How to read it: the identity is in the SAN, built from namespace and ServiceAccount, exactly like ambient. The certificate lives for about 24 hours and istiod renews it automatically. If `jq` prints `null`, the first secret in your output is the root CA: change `[0]` to `[1]`.

3. **Prove plaintext is refused, then loosen one namespace.** The `outside` namespace from week 16 has a `curl` with no sidecar and no ambient label:
   ```bash
   kubectl -n outside exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' -m 5 http://ratings.bookinfo-sc:9080/ratings/1; echo "exit $?"
   ```
   You should see `000` and `exit 56` (connection reset): the `ratings` sidecar demands mTLS and `outside` can't speak it. Now override the mesh-wide rule for `bookinfo-sc` only:
   ```bash
   kubectl apply -f - <<'EOF'
   apiVersion: security.istio.io/v1
   kind: PeerAuthentication
   metadata:
     name: default
     namespace: bookinfo-sc
   spec:
     mtls: {mode: PERMISSIVE}
   EOF
   kubectl -n outside exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' -m 5 http://ratings.bookinfo-sc:9080/ratings/1
   ```
   You should now see `200`. Delete the override and check the call fails once more:
   ```bash
   kubectl -n bookinfo-sc delete peerauthentication default
   kubectl -n outside exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' -m 5 http://ratings.bookinfo-sc:9080/ratings/1
   ```

4. **Write the sidecar-mode allow list.** Create `apps/bookinfo-sc/authz.yaml` with: a namespace default deny (`spec: {}`); the gateway may reach `productpage`; `productpage` may `GET` from `details` and `reviews`; `reviews` may `GET` from `ratings`. Use `selector`, not `targetRefs`. Try it yourself first; the reference is below. Check the gateway's ServiceAccount name, because policies must name it exactly:
   ```bash
   kubectl -n bookinfo-sc get sa
   kubectl apply -f apps/bookinfo-sc/authz.yaml
   curl -s http://$GW/productpage | grep -o 'Ratings service is currently unavailable\|glyphicon-star' | sort | uniq -c
   ```
   (Set `GW` again as on Day 1 if this is a new terminal.) You should see a count of `glyphicon-star` lines (stars render, for `v2`/`v3`) or none at all if the request landed on `reviews-v1`, which shows no stars. Load it a few times. You should never see "Ratings service is currently unavailable".

5. **Adapt the matrix.** Copy week 17's script and point it at the new namespace:
   ```bash
   sed -e 's/kubectl exec deploy\/curl/kubectl -n bookinfo-sc exec deploy\/curl/' \
       -e 's/productpage.default/productpage.bookinfo-sc/' \
       -e 's/get svc bookinfo-gateway-istio/-n bookinfo-sc get svc bookinfo-gateway-istio/' \
       drills/istio/matrix.sh > drills/istio/matrix-sc.sh
   chmod +x drills/istio/matrix-sc.sh && drills/istio/matrix-sc.sh
   ```
   Open the new file and check every `kubectl` line now has `-n bookinfo-sc` or `-n outside`; your week 17 script may differ from the one `sed` expects. If you copied the self-checking version from week 17 Day 5, its `want` column still holds week 17's answers, so read the `got` column and ignore `MISMATCH` for now. You should see something like:
   ```text Expected output, roughly
   gateway -> productpage       200
   curl -> productpage          403
   curl -> ratings              403
   curl -> ratings DELETE       403
   outside -> productpage       000
   ```
   How to read it: `curl` inside the namespace has a valid identity but no ALLOW rule names it, so the sidecars answer 403. `outside` has no identity at all, so it is reset (`000`) before any policy is checked.

6. **Break it: a typo in a principal.** Edit the `ratings` policy in `authz.yaml` so the principal reads `.../sa/bookinfo-reviewz`, apply it, and load the product page a few times. Requests that land on `reviews-v2` or `v3` show "Ratings service is currently unavailable". Read the denial where it happened, in the destination's sidecar:
   ```bash
   kubectl -n bookinfo-sc logs deploy/ratings-v1 -c istio-proxy --tail 5
   ```
   You should see lines with `403` and `rbac_access_denied_matched_policy[none]`, roughly:
   ```text Expected output, roughly
   [2026-12-17T10:02:11.418Z] "GET /ratings/0 HTTP/1.1" 403 - rbac_access_denied_matched_policy[none] - "-" 0 19 0 - ... inbound|9080|| ...
   ```
   `matched_policy[none]` means no ALLOW rule matched, so the default "deny everything not allowed" kicked in. Fix the typo, apply, and check the stars come back.

7. **Commit.**
   ```bash
   git add apps/bookinfo-sc drills/istio clusters/lab-kubeadm/istio/telemetry.yaml
   git commit -m "feat: sidecar mode authorisation for bookinfo-sc"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml apps/bookinfo-sc/authz.yaml
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: allow-nothing
  namespace: bookinfo-sc
spec: {}                       # applies to every pod in the namespace, allows nothing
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
    matchExpressions:          # one policy for two apps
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
The gateway's ServiceAccount name is the Gateway name plus `-istio`. Check yours:
```bash
kubectl -n bookinfo-sc get sa
```
:::

### Check yourself

:::details Which component enforces an L7 AuthorizationPolicy in sidecar mode, and which in ambient mode?
Sidecar mode: the sidecar in each destination pod that the `selector` matches. Ambient mode: the waypoint that serves the Service named in `targetRefs`.
:::

:::details Why did the `outside` client fail even before you wrote any policy in `bookinfo-sc`?
The mesh-wide STRICT PeerAuthentication in `istio-system` already covered `bookinfo-sc`. The `outside` client has no sidecar and isn't in ambient, so it sends plaintext, which the destination sidecar refuses.
:::

:::details What does a namespace `PERMISSIVE` policy override, and why is that worth knowing for migrations?
It overrides the mesh-wide mode for that namespace only, so its workloads accept plaintext as well as mTLS. During a migration you can let not-yet-meshed clients keep working in one namespace without weakening the whole mesh. Remember to remove it afterwards.
:::

:::details How do you tell an authorisation denial from an mTLS refusal, from the client side?
An authorisation denial by an Envoy is an HTTP 403 with `RBAC: access denied`. An mTLS refusal of a plaintext client is a connection reset with no HTTP status (`000`, curl exit 56).
:::

### Extra reading (optional, not needed to finish today)
- [Mutual TLS Migration](https://istio.io/latest/docs/tasks/security/authentication/mtls-migration/): the official sidecar-mode walk from PERMISSIVE to STRICT.

Docs: isec authz mtls

## Day 3: Traffic management with sidecars
Goal: Repeat the week 18 canary, header routing, timeout and fault labs in sidecar mode, and see where the routing decision is made.

:::note
**Outside reading needed today: none.** Everything you need is on this page. The link at the bottom is optional.
:::

### Learn (20 min)

#### Who decides where a request goes?
In week 18 you split `reviews` traffic 90/10 between versions. Somebody has to pick, for each request, which version gets it. The question for today is **which proxy makes that choice**, because the answer changes who has to be in the mesh for your route to work.

- **Ambient mode** decides at the **destination's** side: traffic to the `reviews` Service is sent to the `reviews` waypoint, and the waypoint picks the version. The caller only needs to reach the waypoint.
- **Sidecar mode** decides at the **caller's** side: when `productpage` calls `reviews`, the `productpage` sidecar already holds the routing table and picks the version before the request leaves the pod. The `reviews` sidecars just receive whatever arrives.

#### The taxi analogy
In sidecar mode, every pod has its own taxi driver (the sidecar) with a printed map from istiod. You say "take me to `reviews`", and *your* driver, reading *your* map, decides to go to the v3 building this time. In ambient mode, you take any ride to the `reviews` reception desk (the waypoint), and the receptionist sends you to a building.

The consequence: in sidecar mode, a client **without** a sidecar has no driver with a map. It goes straight to the plain Kubernetes Service, which spreads requests across all `reviews` pods equally, and your carefully weighted route is simply ignored. Where the taxi analogy breaks down: istiod updates every driver's map within seconds whenever you change a route, so all drivers agree.

```text Where the routing decision is made
sidecar:  productpage pod [app → sidecar: "route says 90% v1"] ──▶ reviews-v1 pod
ambient:  productpage pod ──▶ ztunnel ──▶ reviews waypoint ["90% v1"] ──▶ reviews-v1 pod
```

#### Both routing APIs work
Sidecar mode supports both APIs from week 18: Istio's VirtualService with DestinationRule subsets, and the Gateway API HTTPRoute with a Service as its `parentRef`. Week 18's rule still applies: **one API per service**, never a VirtualService and an HTTPRoute for the same host.

#### Seeing what a sidecar was told
Because the decision is made in the client's sidecar, that's where you look. `istioctl proxy-config` asks one Envoy what configuration it actually holds:
- `routes`: the routing table: for a host and path, which cluster(s) and with which weights.
- `clusters`: the possible destinations. In sidecar mode, subsets show up as separate clusters with names like `outbound|9080|v1|reviews.bookinfo-sc.svc.cluster.local` (direction, port, subset, host).

If a route doesn't seem to work, ask the client's sidecar whether it has the route. If it doesn't, the problem is in the config or in istiod; if it does, the problem is downstream.

#### Envoy's response flags
When Envoy can't deliver a request, it writes a short **response flag** in the access log next to the status code. A few you'll meet this week: `NR` (no route matched), `NC` (the route points at a cluster that doesn't exist), `UH` (no healthy endpoints), `UF` (couldn't connect upstream), `UO` (overflow: circuit breaker), `UT` (upstream timeout), `DI` (delay injected), `FI` (fault injected). The access log page in the Istio docs lists them all.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Client-side routing | The caller's sidecar picks the destination version |
| Cluster (Envoy) | A named group of possible destinations, such as one subset of a Service |
| Subset | A DestinationRule's name for a group of pods by label, such as `version: v1` |
| Response flag | Envoy's short code for why a request failed or was changed |
| `proxy-config routes` | Shows the routing table one Envoy holds |

### Do

1. **Clear the policies and load the routing.** Day 2's allow list would block your test client, and it is safe in git, coming back on Day 5. Then apply the sample DestinationRules and week 18's VirtualService into the sidecar namespace:
   ```bash
   kubectl -n bookinfo-sc delete authorizationpolicy --all
   kubectl -n bookinfo-sc apply -f ~/istio-1.32.*/samples/bookinfo/networking/destination-rule-all.yaml
   cd ~/k8s-lab
   grep -n 'namespace:' apps/bookinfo/routing/examples/reviews-vs.yaml
   sed 's/namespace: default/namespace: bookinfo-sc/' apps/bookinfo/routing/examples/reviews-vs.yaml | kubectl apply -f -
   ```
   (Week 18 Day 6 moved `reviews-vs.yaml` into `examples/`.) If the `grep` printed nothing, your file has no `namespace:` line: apply it with the namespace flag instead:
   ```bash
   kubectl -n bookinfo-sc apply -f apps/bookinfo/routing/examples/reviews-vs.yaml
   ```
   If your week 18 VirtualService file also contains DestinationRules, that's fine. You should see `virtualservice.networking.istio.io/reviews created`.

2. **Measure the split, then read it from the client's sidecar.**
   ```bash
   kubectl -n bookinfo-sc exec deploy/curl -- sh -c 'for i in $(seq 100); do curl -s http://reviews:9080/reviews/1; echo; done' | grep -o 'reviews-v[0-9]' | sort | uniq -c
   istioctl proxy-config routes deploy/curl -n bookinfo-sc --name 9080 -o json | grep -A12 weightedClusters | grep -E '"name"|weight'
   istioctl proxy-config clusters deploy/curl -n bookinfo-sc | grep reviews
   ```
   You should see counts close to your VirtualService weights (for 90/10, something like `91 reviews-v1` and `9 reviews-v3`), then the weights in the route, and the clusters:
   ```text Expected output, roughly
       "name": "outbound|9080|v1|reviews.bookinfo-sc.svc.cluster.local",
       "weight": 90
       "name": "outbound|9080|v3|reviews.bookinfo-sc.svc.cluster.local",
       "weight": 10
   reviews.bookinfo-sc.svc.cluster.local    9080   -    outbound   EDS   reviews.bookinfo-sc
   reviews.bookinfo-sc.svc.cluster.local    9080   v1   outbound   EDS   reviews.bookinfo-sc
   reviews.bookinfo-sc.svc.cluster.local    9080   v2   outbound   EDS   reviews.bookinfo-sc
   reviews.bookinfo-sc.svc.cluster.local    9080   v3   outbound   EDS   reviews.bookinfo-sc
   ```
   How to read it: the `curl` sidecar (the client) holds the weights, so it makes the choice. A count of 100 requests is rough; 85/15 for a 90/10 rule is normal noise. If the counts are an even three-way split, the route isn't in effect: check the VirtualService is in the right namespace:
   ```bash
   kubectl -n bookinfo-sc get vs
   ```

3. **Swap to the Gateway API.** Delete the VirtualService (one API per service). Copy week 18's HTTPRoute into this namespace's folder, then open the copy and set rule 2's weights back to 90 for `reviews-v1` and 10 for `reviews-v3` (week 18 ended at 100% on v3, which would make today's measurements dull). Apply it and measure again:
   ```bash
   kubectl -n bookinfo-sc delete virtualservice reviews
   mkdir -p apps/bookinfo-sc/routing
   sed 's/namespace: default/namespace: bookinfo-sc/' apps/bookinfo/routing/reviews-canary.yaml > apps/bookinfo-sc/routing/reviews-canary.yaml
   # edit the weights in apps/bookinfo-sc/routing/reviews-canary.yaml to 90 / 10, then:
   kubectl apply -f apps/bookinfo-sc/routing/reviews-canary.yaml
   kubectl -n bookinfo-sc get httproute reviews -o jsonpath='{.status.parents[0].conditions[*].type}{"\n"}'
   ```
   Run the same 100-request loop. The status line should include `Accepted ResolvedRefs`. The counts should follow the HTTPRoute weights. Run the `proxy-config routes` command again: the weighted clusters now have names built from the per-version Services, such as `outbound|9080||reviews-v1.bookinfo-sc.svc.cluster.local`, instead of subsets. Same decision, same place, different API.

4. **Timeout and fault, on two different services.** Add a 2-second delay to every call to `ratings` with a VirtualService (no other route exists for `ratings`, so no clash), and give `reviews` a 1-second request timeout in its HTTPRoute:
   ```bash
   kubectl apply -f - <<'EOF'
   apiVersion: networking.istio.io/v1
   kind: VirtualService
   metadata:
     name: ratings-delay
     namespace: bookinfo-sc
   spec:
     hosts: [ratings]
     http:
       - fault:
           delay:
             fixedDelay: 2s           # hold every request for 2 seconds
             percentage: {value: 100}
         route:
           - destination: {host: ratings}
   EOF
   kubectl -n bookinfo-sc patch httproute reviews --type=json -p '[{"op":"add","path":"/spec/rules/1/timeouts","value":{"request":"1s"}}]'
   kubectl -n bookinfo-sc exec deploy/curl -- sh -c 'for i in $(seq 30); do curl -s -o /dev/null -w "%{http_code} %{time_total}\n" http://reviews:9080/reviews/1; done' | sort
   ```
   Each line is a status code and the time taken; `sort` groups the codes. You should see a mix: most lines are `200` in a few milliseconds, the requests that went to `reviews-v1` (which never calls `ratings`); roughly one in ten is `504` after about `1.0` seconds, the requests that went to `reviews-v3`, which waited for the slow `ratings` and were cut off. That mix is the lesson: the timeout bounds the damage from a slow dependency one hop further on. Who applied the timeout? The `curl` pod's sidecar, because it is the client of `reviews`. (Through the product page you would rarely see the error: `productpage` retries `reviews` once, and the retry usually lands on v1.)

5. **Break it: route to a subset nobody defined.** Remove the HTTPRoute and apply a VirtualService that sends everything to subset `v4`:
   ```bash
   kubectl -n bookinfo-sc delete httproute reviews
   kubectl apply -f - <<'EOF'
   apiVersion: networking.istio.io/v1
   kind: VirtualService
   metadata:
     name: reviews
     namespace: bookinfo-sc
   spec:
     hosts: [reviews]
     http:
       - route:
           - destination: {host: reviews, subset: v4}
   EOF
   istioctl analyze -n bookinfo-sc
   kubectl -n bookinfo-sc exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://reviews:9080/reviews/1
   kubectl -n bookinfo-sc logs deploy/curl -c istio-proxy --tail 2
   ```
   You should see an analyser error along the lines of `Error [IST0101] (VirtualService bookinfo-sc/reviews) Referenced host+subset in destinationrule not found: "reviews+v4"`, then `503`, and an access log line with `503` and a response flag, most likely `NC` (the route names a cluster that doesn't exist; some releases show `NR`). Read the order of evidence: the analyser tells you *why*, the status code tells you *that*, and the flag tells you *where* in Envoy it failed. Fix it by deleting this VirtualService and re-applying the HTTPRoute from step 3.

6. **Clean up and commit.** Remove the fault, keep the routing in git:
   ```bash
   kubectl -n bookinfo-sc delete virtualservice ratings-delay reviews --ignore-not-found
   cp ~/istio-1.32.*/samples/bookinfo/networking/destination-rule-all.yaml apps/bookinfo-sc/routing/
   git add apps/bookinfo-sc/routing && git commit -m "feat: sidecar mode routing for bookinfo-sc"
   ```
   The file in git is the 90/10 canary without the 1-second timeout you patched in live; that was an experiment (the 2-second timeouts from week 18 are still in the file). Add a line to `notes/mistakes.md` about the undefined subset.

### Check yourself

:::details In sidecar mode, does a route on `reviews` apply to calls from a pod outside the mesh? Why?
No. The routing decision is made by the caller's sidecar. A caller without a sidecar sends straight to the plain Kubernetes Service, which spreads requests across all `reviews` pods regardless of your route.
:::

:::details Which `istioctl proxy-config` subcommand shows the weights the client will use, and on which pod do you run it?
`istioctl proxy-config routes`, run against the client's pod (for example `deploy/curl` or `deploy/productpage-v1`), not the destination's.
:::

:::details What did `istioctl analyze` say about the undefined subset, and what did the client see?
An IST0101 "referenced host+subset not found" error. The client got a 503, with a response flag in its sidecar's access log saying the route pointed at no usable cluster (`NC`, or `NR` in some releases).
:::

:::details Only some requests got a 504 in step 4. Why not all of them?
Only `reviews-v2` and `v3` call `ratings`. Requests the canary sent to `reviews-v1` never touched the delayed service, so they finished within the timeout.
:::

### Extra reading (optional, not needed to finish today)
- [Traffic Shifting](https://istio.io/latest/docs/tasks/traffic-management/traffic-shifting/): the official sidecar-mode weighted VirtualService, to compare with yours.

Docs: itm proxycmd analyze

## Day 4: Measure the difference
Goal: Put numbers on what sidecars cost compared with ambient, and write the comparison table.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (20 min)

#### Why measure at all
People argue about sidecar versus ambient mode with strong opinions and few numbers. You have both modes running on the same cluster with the same app, which is the perfect setup to replace opinions with measurements. Your numbers come from one small lab, so they won't match anyone's benchmark, but the *shape* of the difference will be clear.

#### Where the cost comes from
Go back to the bodyguard picture from Day 1. In sidecar mode you pay for one bodyguard per person: each sidecar is a whole Envoy, with its own memory for configuration, its own CPU for every request, and its own certificate. Bookinfo has six app pods plus `curl`, so seven Envoys, each with a copy of the mesh's configuration.

In ambient mode you pay for one ztunnel per **node** (whatever the number of pods on it), plus one waypoint per namespace that needs L7. With many small pods, the difference adds up quickly. With a few large pods, it matters less.

```text What runs, for the same Bookinfo
sidecar mode (bookinfo-sc)                ambient mode (default)
  7 pods × istio-proxy (Envoy)              ztunnel × number of nodes (shared by all namespaces)
  1 gateway (Envoy)                         1 waypoint (Envoy) for the namespace
                                            1 gateway (Envoy)
```

#### Latency
Every proxy hop adds a little time. In sidecar mode a request from `productpage` to `reviews` passes through two Envoys (the caller's sidecar and the callee's). In ambient mode with a waypoint it passes through the caller's ztunnel, the waypoint and the callee's ztunnel. ztunnel is a small, fast L4 proxy written in Rust; the waypoint is a full Envoy. Which mode is faster in your lab is exactly what you measure today, with **percentiles**:
- **p50** (the median): half of requests were faster than this. "Typical".
- **p99**: 99% were faster. "The slow tail", which users notice.

#### Operations matter as much as megabytes
Some differences aren't about resources:
- **Joining the mesh.** Sidecar: restart every pod. Ambient: add a namespace label, no restart.
- **Upgrading the proxy.** Sidecar: restart every pod to get the new Envoy. Ambient: upgrade the ztunnel DaemonSet node by node, and waypoints separately (week 21).
- **Start-up order.** With classic sidecars the app could start before its proxy was ready and fail its first calls; native sidecars (Day 1) fix that.
- **Jobs.** A classic sidecar never exits, so a Job's pod never finishes. Native sidecars are stopped when the main container is done, so the Job completes.

Sidecar mode has real advantages too: every pod has full L7 features with no extra hop, it has the longest history and the most documentation, and a few features are only available there (for example `EnvoyFilter` patches applied directly to an app's proxy, and virtual machine workloads). That list shrinks with each release, so check the "Migrate from sidecar to ambient" page for your version before you rely on it.

#### Words you just met

| Word | Plain meaning |
|---|---|
| p50 / p99 | The time under which 50% / 99% of requests finished |
| fortio | Istio's load-testing tool: sends requests at a set rate and reports percentiles |
| `kubectl top` | Shows current CPU and memory use per pod or container, from metrics-server |
| `m` (CPU) / `Mi` (memory) | Thousandths of a CPU core / mebibytes |

### Do

1. **Memory and CPU, side by side.** metrics-server is already on lab-kubeadm.
   ```bash
   kubectl top pods -n bookinfo-sc --containers | sort -k4 -h
   kubectl top pods -n default
   kubectl top pods -n istio-system
   ```
   You should see something like this (your numbers will differ):
   ```text Expected output, roughly
   POD                         NAME          CPU(cores)   MEMORY(bytes)
   details-v1-79d...           istio-proxy   4m           38Mi
   ratings-v1-5d8...           istio-proxy   4m           39Mi
   ...
   productpage-v1-6c8...       productpage   6m           60Mi
   reviews-v1-7f9...           reviews       9m           150Mi

   NAME                        CPU(cores)   MEMORY(bytes)
   waypoint-5f7...             5m           45Mi
   ...
   ztunnel-4xk2p               3m           12Mi
   ztunnel-9fjq7               4m           14Mi
   ztunnel-tq8d2               2m           10Mi
   ```
   How to read it: add up every `istio-proxy` line in `bookinfo-sc`, then add up the ztunnel pods plus `default`'s waypoint. Remember ztunnel is shared by every ambient namespace, so its total doesn't grow when you add pods. A tip for the sums, which adds up the sidecar memory:
   ```bash
   kubectl top pods -n bookinfo-sc --containers | awk '$2=="istio-proxy"{sub("Mi","",$4); s+=$4} END{print s" Mi"}'
   ```
   If `kubectl top` says `metrics not available yet`, wait a minute and try again.

2. **Latency under the same load.** Week 18's fortio runs in `default` (ambient). Deploy a second one in `bookinfo-sc` (it gets a sidecar) and run the same test from each:
   ```bash
   kubectl -n bookinfo-sc apply -f ~/istio-1.32.*/samples/httpbin/sample-client/fortio-deploy.yaml
   kubectl -n bookinfo-sc rollout status deploy/fortio-deploy
   kubectl -n bookinfo-sc exec deploy/fortio-deploy -c fortio -- /usr/bin/fortio load -c 4 -qps 50 -t 30s -loglevel Warning http://productpage:9080/productpage 2>&1 | grep -E 'target 50%|target 99%|Code '
   kubectl exec deploy/fortio-deploy -c fortio -- /usr/bin/fortio load -c 4 -qps 50 -t 30s -loglevel Warning http://productpage:9080/productpage 2>&1 | grep -E 'target 50%|target 99%|Code '
   ```
   Read it: `-c 4` means 4 connections in parallel, `-qps 50` means 50 requests a second in total, `-t 30s` runs for 30 seconds. You should see lines like:
   ```text Expected output, roughly
   # target 50% 0.0184
   # target 99% 0.0721
   Code 200 : 1500 (100.0 %)
   ```
   The targets are in **seconds**: here p50 is 18 ms and p99 is 72 ms. Record both for each mode. If you see `Code 403` or `Code -1`, a policy is still blocking fortio: in `bookinfo-sc` you removed them on Day 3; in `default`, check with the command below. Run each test twice: the first run warms caches, and a busy laptop gives noisy numbers. Write down the conditions (other things running, number of nodes). To list policies in `default`:
   ```bash
   kubectl get authorizationpolicy
   ```

3. **Restart time.** Time a restart in each namespace and watch the start-up order of a sidecar pod:
   ```bash
   kubectl -n bookinfo-sc rollout restart deploy/ratings-v1 && time kubectl -n bookinfo-sc rollout status deploy/ratings-v1
   kubectl rollout restart deploy/ratings-v1 && time kubectl rollout status deploy/ratings-v1
   kubectl -n bookinfo-sc get pod -l app=ratings -o jsonpath='{range .status.initContainerStatuses[*]}{.name} {.started}{"\n"}{end}'
   ```
   You should see the sidecar version take a few seconds longer: it has an extra image to start and must be ready before the app starts. The last command lists the init containers: with native sidecars, `istio-proxy` shows `true` for started.

4. **A Job in each mode.** This is the classic sidecar headache:
   ```bash
   kubectl -n bookinfo-sc create job once --image=busybox -- sh -c 'echo done'
   kubectl create job once --image=busybox -- sh -c 'echo done'
   sleep 30; kubectl -n bookinfo-sc get job once; kubectl get job once
   ```
   With native sidecars (most likely on Istio 1.32 and current Kubernetes), both Jobs show `Complete 1/1`. With classic sidecars, the `bookinfo-sc` Job stays `Running` forever because `istio-proxy` never exits. Your result tells you which kind you have; it should agree with what you found on Day 1. Clean up:
   ```bash
   kubectl -n bookinfo-sc delete job once
   kubectl delete job once
   ```

5. **Write the table.** Create `notes/sidecar-vs-ambient.md` with one row per question and one column per mode:
   ```text notes/sidecar-vs-ambient.md (shape)
   | Question                      | Sidecar (bookinfo-sc) | Ambient (default) |
   |-------------------------------|-----------------------|-------------------|
   | Proxy memory per app pod      | ~40 Mi                | 0 (shared)        |
   | Total proxy memory            | ...                   | ztunnels + waypoint |
   | p50 / p99 productpage         | ...                   | ...               |
   | Restart needed to join        | yes                   | no                |
   | Where L4 policy runs          | destination sidecar   | ztunnel           |
   | Where L7 policy runs          | destination sidecar   | waypoint          |
   | Who picks the route           | client sidecar        | destination waypoint |
   | Routing APIs                  | VirtualService, HTTPRoute | HTTPRoute (VirtualService alpha) |
   | Proxy upgrade impact          | restart every pod     | ztunnel per node, waypoints by tag |
   | Job behaviour                 | ...                   | completes         |
   ```
   Fill in every `...` from your own measurements; the numbers above are only placeholders.

6. **Commit.**
   ```bash
   git add notes && git commit -m "notes: sidecar vs ambient measurements"
   ```

### Check yourself

:::details Roughly how much memory did the sidecars in `bookinfo-sc` use in total, compared with ztunnel and the waypoint?
Your own numbers are the answer. As a shape: several tens of Mi per sidecar, times seven or eight, against a few tens of Mi for all the ztunnels together plus one waypoint. The sidecar total grows with every pod; the ambient total mostly doesn't.
:::

:::details Why does joining sidecar mode need a restart and joining ambient doesn't?
A sidecar is a container added to the pod spec at creation by a webhook, and a running pod's container list can't be changed. Ambient redirects the pod's traffic to the node's ztunnel from outside the pod (via the CNI agent), so nothing in the pod spec changes.
:::

:::details Name one feature that still needs sidecar mode.
Examples: `EnvoyFilter` patches on an application's own proxy, or virtual machine workloads. Check the migration guide for your release, because this list shrinks over time.
:::

:::details What does p99 tell you that p50 doesn't?
p50 is the typical request. p99 is the slow tail: one request in a hundred is slower than this. A mesh change that leaves p50 alone but doubles p99 is still felt by users.
:::

Docs: side ambdata arch

## Day 5: Migrate the namespace to ambient
Goal: Move `bookinfo-sc` from sidecars to ambient following the official sequence, and note the window where L7 policy isn't enforced.

:::note
**Outside reading needed today:** the Istio page [Migrate from Sidecar to Ambient](https://istio.io/latest/docs/ambient/migrate/) **for your exact release** (use the version selector on istio.io if your release isn't the latest). About 15 minutes. Why: migration is still changing between Istio releases, and the official page is the authority on the order of steps and on which resources are supported. This page teaches you the ideas and gives you a sequence that matched the guide when it was written; step 1 asks you to compare the two and write down any differences before you start.
:::

### Learn (25 min)

#### The problem: changing the engine while the car is moving
You have a working namespace in sidecar mode with real security policies. You want it in ambient mode, without an outage and without a period where anyone can call anything. Both modes can run in one mesh and talk to each other, so you can move one namespace at a time. The hard part is that each mode expects its policies written differently (Day 2): `selector` policies are enforced by sidecars, `targetRefs` policies by waypoints. During the move, some pods have sidecars and some don't.

#### The house-move analogy
Moving house, you don't carry the furniture out and *then* look for a new house. You get the new house ready first (keys, electricity), move the furniture, check everything arrived, and only then hand back the old keys. The migration has the same shape:

1. **New house ready:** ambient components installed (you have them since week 16) and a waypoint for the namespace.
2. **Translate the rules:** write the ambient versions of your policies and routes next to the old ones.
3. **Move:** label the namespace for ambient, remove the injection label, restart the pods so they come back without sidecars.
4. **Swap the rules:** apply the ambient policies, remove the sidecar ones.
5. **Check, and keep the old keys until you're sure** (Day 6 rolls back).

#### How each resource translates

| In sidecar mode | In ambient mode |
|---|---|
| Namespace label `istio-injection=enabled` | `istio.io/dataplane-mode=ambient`, plus `istio.io/use-waypoint=waypoint` if you need L7 |
| AuthorizationPolicy with only L4 rules (principals, namespaces, ports) | Can stay as it is: ztunnel enforces it |
| AuthorizationPolicy with L7 rules (methods, paths), `selector` | Rewrite with `targetRefs` to the Service, enforced by the waypoint |
| VirtualService | HTTPRoute (VirtualService in ambient is Alpha) |
| DestinationRule subsets used for routing | Per-version Services (Bookinfo already has them) |
| DestinationRule traffic policy (pools, outlier detection) | Stays; the waypoint applies it |

#### The gap you must plan for
Look at the order again. The old `selector` L7 policies only work while the pods have sidecars. The new `targetRefs` policies only work once traffic flows through the waypoint, which happens when the pods are in ambient. In between, while pods restart, there is a window where **neither** set fully applies. The migration guide warns about exactly this. You can't remove it completely, but you can keep it short: have everything written and tested beforehand, and keep the L4 default deny in place the whole time, so the gap is "L7 rules missing", never "anyone can call anything".

There is a second subtlety: while some pods still have sidecars, traffic **from a sidecar pod to an ambient pod may skip the destination's waypoint**, so waypoint policies don't apply to it. Check the guide for your release, because this has been improving.

#### Two L4 rules you must not forget
After the move, the namespace-wide `allow-nothing` policy (no selector, no targetRefs) is enforced by ztunnel at every pod. Two callers now arrive at the pods at L4:
- the **ingress gateway**, which by default sends straight to `productpage` and does not pass through the waypoint (week 17), and
- the **waypoint** itself, for everything it forwards: ztunnel sees the waypoint's identity, not the original caller's.

So ambient needs one extra L4 ALLOW for those two identities. Forget it and everything fails with connection resets, even though your L7 rules are perfect. This is week 17's lesson again, and it's the most common migration mistake.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Migration window | The time during which some pods have moved and some haven't |
| Enforcement gap | A period where a policy exists but no proxy enforces it |
| `istio.io/use-waypoint` | Namespace (or Service) label saying which waypoint serves it |
| HBONE | The mTLS tunnel ambient uses between ztunnels and waypoints (port 15008) |

### Do

1. **Read the guide and get the starting state.** Read the migration page for your release (see the box at the top). In `notes/week-19.md`, list any step that differs from steps 2 to 5 below; if the guide says something different, follow the guide. Then put Day 2's policies back and the Day 3 canary in place, and check the matrix:
   ```bash
   cd ~/k8s-lab
   kubectl apply -f apps/bookinfo-sc/authz.yaml
   kubectl apply -f apps/bookinfo-sc/routing/reviews-canary.yaml
   drills/istio/matrix-sc.sh
   ```
   You should see the same matrix as on Day 2 (gateway 200, curl 403, outside 000).

2. **Write the ambient versions beside the old ones, without applying them.** In `apps/bookinfo-sc/ambient/` write `waypoint.yaml` (or generate it, shown below) and `authz.yaml`: the three L7 policies rewritten with `targetRefs`, plus the L4 policy for the gateway and the waypoint. Keep the namespace `allow-nothing` as it is. To generate the waypoint file instead of typing it:
   ```bash
   mkdir -p apps/bookinfo-sc/ambient
   istioctl waypoint generate -n bookinfo-sc > apps/bookinfo-sc/ambient/waypoint.yaml
   ```
   Check your files before they touch the cluster:
   ```bash
   istioctl analyze -n bookinfo-sc -f apps/bookinfo-sc/ambient/
   ```
   The reference is below; try it yourself first. Warnings about the waypoint not existing yet are expected at this stage.

3. **Start a heartbeat.** In a second terminal, watch the product page once a second for the whole migration:
   ```bash
   GW=$(kubectl -n bookinfo-sc get gateway bookinfo-gateway -o jsonpath='{.status.addresses[0].value}')
   while true; do printf '%s %s\n' "$(date +%T)" "$(curl -s -o /dev/null -w '%{http_code}' -m 2 http://$GW/productpage)"; sleep 1; done | tee ~/migrate.log
   ```
   You should see a line like `10:31:02 200` every second. Leave it running; stop it with `Ctrl+C` at step 5.

4. **Switch the namespace.** In the first terminal, run these one at a time and read each result before the next:
   ```bash
   kubectl apply -f apps/bookinfo-sc/ambient/waypoint.yaml
   kubectl -n bookinfo-sc rollout status deploy/waypoint
   kubectl label namespace bookinfo-sc istio.io/dataplane-mode=ambient istio.io/use-waypoint=waypoint
   kubectl label namespace bookinfo-sc istio-injection-
   kubectl apply -f apps/bookinfo-sc/ambient/authz.yaml
   kubectl -n bookinfo-sc rollout restart deploy
   kubectl -n bookinfo-sc get pods -w        # Ctrl+C when every app pod is 1/1 Running
   kubectl -n bookinfo-sc delete authorizationpolicy productpage details-reviews ratings
   ```
   What each line does:
   - The waypoint comes first, so the new house is ready.
   - The ambient label doesn't affect pods that still have sidecars (ztunnel leaves them alone), so it's safe before the restart.
   - Removing `istio-injection` means the next pods are created without sidecars. The trailing `-` removes a label.
   - The new `targetRefs` policies go in *before* the restart. While pods still have sidecars they do nothing, and they take effect the moment traffic flows through the waypoint.
   - The restart replaces every pod: new ones are `1/1` and captured by ztunnel.
   - The old `selector` policies are removed last. This only works because the new L7 policies have different names (the reference uses an `-l7` suffix). With the same names, applying the new file would have replaced the old policies too early. Check your names before you run this.

5. **Check the result.** Stop the heartbeat with `Ctrl+C`, then:
   ```bash
   istioctl ztunnel-config workloads | grep bookinfo-sc
   istioctl proxy-status | grep bookinfo-sc
   drills/istio/matrix-sc.sh
   grep -vc ' 200$' ~/migrate.log
   ```
   You should see every `bookinfo-sc` pod listed by ztunnel with protocol `HBONE`; `proxy-status` lists only the gateway and the waypoint for `bookinfo-sc` (the app pods have no Envoy any more); the matrix gives the same answers as on Day 2; and the last number is how many seconds of the heartbeat were not 200. A handful during the restart is normal on a small lab. Also run the split loop from Day 3 against `reviews` and check the canary still works through the waypoint.

   If the matrix shows `000` for the gateway too, ztunnel is denying the gateway or the waypoint at L4. Check the `l4-gateway-waypoint` policy's principals against the real ServiceAccount names, and look for denials in the ztunnel log:
   ```bash
   kubectl -n bookinfo-sc get sa
   kubectl -n istio-system logs ds/ztunnel --tail 50 | grep -i deny
   ```

6. **Write it down and commit.** In `notes/week-19.md`, record: the labels added and removed, which resources you deleted, rewrote or kept, the number of non-200 heartbeat lines and which step they happened in, and the differences you found from the official guide.
   ```bash
   git add apps/bookinfo-sc notes && git commit -m "feat: migrate bookinfo-sc to ambient"
   ```

:::details Stuck? Reference solution (write yours first)
```yaml apps/bookinfo-sc/ambient/waypoint.yaml
apiVersion: gateway.networking.k8s.io/v1
kind: Gateway
metadata:
  name: waypoint
  namespace: bookinfo-sc
  labels:
    istio.io/waypoint-for: service    # this waypoint handles traffic addressed to Services
spec:
  gatewayClassName: istio-waypoint
  listeners:
    - name: mesh
      port: 15008                     # HBONE, the ambient tunnel port
      protocol: HBONE
```
```yaml apps/bookinfo-sc/ambient/authz.yaml
# L4, enforced by ztunnel: let the gateway and the waypoint reach the pods.
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: l4-gateway-waypoint
  namespace: bookinfo-sc
spec:
  action: ALLOW
  rules:
    - from:
        - source:
            principals:
              - cluster.local/ns/bookinfo-sc/sa/bookinfo-gateway-istio
              - cluster.local/ns/bookinfo-sc/sa/waypoint
---
# L7, enforced by the waypoint. New names, so they don't replace the sidecar ones early.
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: productpage-l7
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
  name: details-reviews-l7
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
  name: ratings-l7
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
Two things to notice. First, the gateway goes straight to `productpage` without the waypoint (unless the Service has `istio.io/ingress-use-waypoint=true`), so `productpage-l7` mainly matters for in-mesh callers such as `curl`, which it denies. Second, the waypoint's ServiceAccount is normally called `waypoint`; check it after step 4:
```bash
kubectl -n bookinfo-sc get sa
```
:::

### Check yourself

:::details Why can't the old selector-based L7 policies simply be kept after the switch?
After the switch the pods have no sidecars, so a `selector` policy lands on ztunnel, which can't read HTTP methods or paths. An ALLOW rule it can't evaluate never matches. L7 rules must move to the waypoint with `targetRefs`.
:::

:::details Why did you need an extra L4 ALLOW for the gateway and the waypoint?
The namespace's `allow-nothing` policy is now enforced by ztunnel. ztunnel sees the waypoint's identity for everything the waypoint forwards, and the gateway's identity for ingress traffic that skips the waypoint. Without an ALLOW for those two identities, every connection is reset.
:::

:::details What happens to a request from a sidecar pod in another namespace to `reviews` after the migration, with respect to the waypoint?
According to the migration guide, during a mixed migration traffic from a sidecar pod to an ambient pod may skip the destination's waypoint, so waypoint L7 policies and routes don't apply to it. Check the guide for your release, as this has been changing.
:::

:::details Where in the sequence is the L7 enforcement gap, and how did you keep it short?
Between the moment pods lose their sidecars and the moment their traffic flows through the waypoint with the new policies, during the restart. Keeping it short: write and check the new policies first, apply them before the restart, and keep the L4 default deny in place throughout.
:::

Docs: ambmig wp authz

## Day 6 (weekend): Migrate back and forth, from git
Goal: Make the migration repeatable from the repo, reverse it, redo it, and clean up. Allow about 3 hours.

:::note
**Outside reading needed today: none.** You use the migration guide you already read on Day 5 and this page.
:::

### Learn (15 min)

#### Why do it twice
A migration you've done once, by hand, from shell history, is a story, not a procedure. If something goes wrong next month in a real cluster, you want two things: a way back that you've already tested, and both "before" and "after" written down as files someone can review. Today you turn Day 5 into exactly that.

#### Base and overlays
You met Kustomize in earlier phases. The idea in one sentence: a **base** holds what never changes, and each **overlay** holds only the differences for one situation. Here the app (Bookinfo, `curl`, the Gateway) is the same in both modes; only the mesh wiring differs:

```text apps/bookinfo-sc/
base/                  Bookinfo, versions, curl, gateway   (same in both modes)
sidecar/               namespace with istio-injection=enabled
                       selector-based policies (authz.yaml from Day 2)
                       routing (HTTPRoute canary, DestinationRules)
ambient/               namespace with dataplane-mode=ambient and use-waypoint=waypoint
                       waypoint.yaml
                       targetRefs policies + L4 gateway/waypoint policy (Day 5)
                       routing (HTTPRoute canary)
```

Then `kubectl kustomize apps/bookinfo-sc/sidecar` and `.../ambient` print the two complete states, and `diff` between them is the migration, in one screen.

#### What `apply` does not do for you
`kubectl apply -k` creates and updates objects. It does **not** delete objects that exist in the cluster but not in the overlay, and it doesn't remove labels that were added with `kubectl label` by hand. So switching overlays always has a "remove what the other mode added" step. That's where rollbacks go wrong: a leftover object from the other mode silently changes behaviour. Phase 7's GitOps tools can prune automatically; for now, you do it deliberately.

#### Rolling back is the same steps, reversed
1. Apply the sidecar overlay (brings back `istio-injection` and the selector policies; the selector L7 policies do nothing until pods have sidecars).
2. Remove the ambient labels from the namespace.
3. Restart the pods, which come back `2/2`.
4. Delete the ambient-only objects: the waypoint and the `targetRefs` and L4 gateway/waypoint policies.
5. Run the matrix.

#### Words you just met

| Word | Plain meaning |
|---|---|
| Base | The Kustomize folder with what every variant shares |
| Overlay | A Kustomize folder that adds or changes things on top of a base |
| Prune | Deleting objects that are no longer in the files; `apply` doesn't do it by default |
| Leftover | An object from the previous mode still in the cluster after a switch |

### Do

1. **Restructure the folder.** Move files so that `apps/bookinfo-sc/` has `base/`, `sidecar/` and `ambient/`, each with its own `kustomization.yaml`. The namespace file goes into each overlay, not into `base/`, because its labels are what differ. A reference is below. Build both and check they produce valid YAML:
   ```bash
   kubectl kustomize apps/bookinfo-sc/sidecar | grep -c '^kind:'
   kubectl kustomize apps/bookinfo-sc/ambient | grep -c '^kind:'
   ```
   You should see two counts, a little over 20 each. An error such as `accumulating resources: ... no such file` means a path in a `kustomization.yaml` is wrong.

2. **Read the difference.**
   ```bash
   diff <(kubectl kustomize apps/bookinfo-sc/sidecar) <(kubectl kustomize apps/bookinfo-sc/ambient)
   ```
   You should see the namespace labels change, the selector policies on one side, and the waypoint plus `targetRefs` policies on the other. Lines starting `<` are only in sidecar; `>` only in ambient. This is the list of what to delete when you switch.

3. **Roll back to sidecar mode** (the namespace is in ambient since Day 5). Start the heartbeat from Day 5 in a second terminal first, then:
   ```bash
   kubectl apply -k apps/bookinfo-sc/sidecar
   kubectl label ns bookinfo-sc istio.io/dataplane-mode- istio.io/use-waypoint-
   kubectl -n bookinfo-sc rollout restart deploy
   kubectl -n bookinfo-sc get pods -w          # Ctrl+C when app pods are 2/2
   kubectl -n bookinfo-sc delete authorizationpolicy l4-gateway-waypoint productpage-l7 details-reviews-l7 ratings-l7
   kubectl -n bookinfo-sc delete gateway waypoint
   drills/istio/matrix-sc.sh
   ```
   You should see app pods back at `2/2` and the Day 2 matrix. Check nothing ambient is left:
   ```bash
   kubectl get ns bookinfo-sc --show-labels
   istioctl waypoint list -n bookinfo-sc
   ```
   The labels should show only `istio-injection=enabled` (plus the standard ones), and the list should show no waypoint.

4. **Migrate forward again**, from the ambient overlay, in Day 5's order: waypoint, labels (the overlay's namespace file sets them), new policies, restart, then delete the selector policies. Time it, and count the heartbeat errors again. It should be quicker and calmer than Day 5.

5. **Write the procedure.** In `notes/week-19.md`, write both directions as numbered steps with the check to run after each one (for example "after restart: all pods 1/1, `istioctl ztunnel-config workloads | grep bookinfo-sc` shows HBONE"). Someone else should be able to follow it.

6. **Clean up.** One copy of Bookinfo is enough for the coming weeks, and lab-kubeadm's memory is limited. Keep the Telemetry access-log resource: week 20 builds on it.
   ```bash
   kubectl delete -k apps/bookinfo-sc/ambient
   kubectl get ns bookinfo-sc            # NotFound, after it finishes terminating
   ```
   The manifests stay in git.

7. **Commit, push, open a pull request and merge.**
   ```bash
   git add . && git commit -m "notes: week 19 sidecar mode and migration" && git push -u origin phase-05/week-19-sidecar
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

:::details Stuck? Reference layout (write yours first)
```yaml apps/bookinfo-sc/base/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
resources:
  - bookinfo.yaml
  - bookinfo-versions.yaml
  - curl.yaml
  - bookinfo-gateway.yaml
```
```yaml apps/bookinfo-sc/sidecar/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: bookinfo-sc
resources:
  - ../base
  - namespace.yaml            # labels: istio-injection: enabled
  - authz.yaml                # Day 2's selector policies
  - ../routing                # or list the routing files here
```
```yaml apps/bookinfo-sc/ambient/kustomization.yaml
apiVersion: kustomize.config.k8s.io/v1beta1
kind: Kustomization
namespace: bookinfo-sc
resources:
  - ../base
  - namespace.yaml            # labels: istio.io/dataplane-mode: ambient, istio.io/use-waypoint: waypoint
  - waypoint.yaml
  - authz.yaml                # Day 5's targetRefs and L4 policies, plus allow-nothing
  - ../routing/reviews-canary.yaml
```
If `../routing` is a plain folder without its own `kustomization.yaml`, list the files individually instead. Kustomize refuses to load files from outside an overlay's folder unless they are under a folder with a `kustomization.yaml`, or you run with `--load-restrictor LoadRestrictionsNone`; the simplest fix is to give `routing/` its own `kustomization.yaml`.
:::

### Break it on purpose
Do this before step 6's clean-up (or re-apply the ambient overlay first). Roll back to sidecar mode again, but skip deleting the ambient-only objects in step 3, then look at what is left:

```bash
istioctl analyze -n bookinfo-sc
kubectl -n bookinfo-sc get authorizationpolicy,gateway
```

:::details What goes wrong, and how do you spot it?
The `l4-gateway-waypoint` policy has no selector, so in sidecar mode every sidecar enforces it: the gateway and the (now unused) waypoint identity are allowed to reach *every* pod, which is wider than your Day 2 allow list. The `-l7` policies point at Services through `targetRefs`; with no waypoint in use they enforce nothing, which is easy to mistake for protection when you read the YAML. The leftover waypoint keeps running and costing memory. Nothing errors, which is the danger. The `diff` from step 2 is your checklist of what to delete. Clean up afterwards.
:::

### Check yourself

:::details Could you migrate the namespace again tomorrow from the repo alone?
You should be able to: both overlays are in git, and `notes/week-19.md` lists both directions with checks. If any step relied on something not in the repo (a hand-added label, a one-off `kubectl patch`), put it in the repo now.
:::

:::details Which step of the rollback is the one most likely to be forgotten?
Deleting the objects that only exist in the mode you're leaving (the waypoint and the `targetRefs`/L4 policies, or the ambient labels). `kubectl apply` never deletes them for you.
:::

:::details After this week, which mode would you choose for a new cluster, and what single feature might change your mind?
There's no single right answer. Most new clusters would start with ambient (lower cost, no restarts, simpler upgrades); a hard need for a sidecar-only feature, such as an `EnvoyFilter` on an app's own proxy or VM workloads, would push you to sidecars for that workload.
:::

Docs: ambmig side kust

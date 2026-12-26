---
phase: 5
name: Istio
weeks: Weeks 16 to 21
span: 6
cluster: lab-kubeadm
title: Secure, route and observe traffic without changing app code
art: p5
cka: no
links: istio amb ica
---
Secure, route and observe traffic between services without changing application code, in both of Istio's data plane modes.

## Intro
Ambient is where the project is investing: Istio 1.32 is current (released 9 November 2026; check the supported-releases page for the latest patch), ambient multi-network multicluster is beta in the docs, and the docs include a guide for migrating from sidecars to ambient. Learn ambient first, then sidecar mode for comparison. Run this phase on lab-kubeadm: K3s keeps its CNI files in non-standard locations, so follow the K3s notes in the Istio docs if you try it there.

## Concepts: What you need to understand

### What a mesh does
Many small services all need the same things from the network: encryption, knowing who is calling, retries, routing and measurements. A service mesh moves those jobs out of every app and into shared infrastructure, like a company post room that seals, labels and tracks all the mail so each department does not have to. Every service then gets them the same way.

**Taught in:** [Week 16, Day 1](#week-16)

Docs: what

### istiod, the control plane
istiod is Istio's brain. It watches Kubernetes and Istio resources, acts as the certificate authority that issues each workload its ID, and pushes configuration to the proxies that carry the traffic. Traffic keeps flowing with the last configuration it received if istiod is briefly down, but changes and new certificates wait.

**Taught in:** [Week 16, Day 1](#week-16)

Docs: arch

### Sidecar mode
In sidecar mode an Envoy proxy runs inside every Pod, like a bodyguard beside each person, and catches all traffic in and out. You get the full set of HTTP-level (L7) features everywhere, but each Pod pays for an extra proxy and must be restarted to join.

**Taught in:** [Week 19, Day 1](#week-19)

Docs: side

### Ambient mode
Ambient mode has no sidecars. A small `ztunnel` on each node handles encrypted L4 (connection-level) traffic for every enrolled Pod using mTLS over HBONE. Where you need HTTP-aware features such as routing, retries and L7 authorisation, you add an optional `waypoint` proxy for that namespace. Pods join without a restart.

**Taught in:** [Week 16, Day 2](#week-16), [Week 16, Day 3](#week-16), [Week 16, Day 5](#week-16)

Docs: amb wp

### Identity is the ServiceAccount
Each workload gets an ID card built from its namespace and ServiceAccount, a SPIFFE identity such as `spiffe://cluster.local/ns/default/sa/reviews`. AuthorizationPolicies decide who may call whom by matching these identities rather than IP addresses, which change all the time.

**Taught in:** [Week 16, Day 3](#week-16), [Week 17, Day 1](#week-17), [Week 17, Day 2](#week-17)

Docs: isec authz

### Two routing APIs
Istio can describe traffic rules in two ways. Its own `VirtualService` and `DestinationRule` objects are the older style; the Kubernetes Gateway API (`Gateway` and `HTTPRoute`) is the newer standard, which ambient waypoints use natively. For most jobs the two are equivalent, so you build the same canary both ways to see the differences.

**Taught in:** [Week 18, Day 1](#week-18), [Week 18, Day 2](#week-18)

Docs: itm igw

## Checklist: Optional: Istio Certified Associate
- ica: Decide on, and maybe sit, the ICA: about 120 minutes, 15 to 20 hands-on tasks, 68% pass mark, $250 per current guides. Traffic management and security carry most weight. Check which Istio version it uses. Docs: ica

## Commands: Commands and manifests

```bash Install ambient with istioctl
istioctl install --set profile=ambient --skip-confirmation
```

Install the Gateway API CRDs if they are missing. Set `GW` to the version the Istio docs give:

```bash Gateway API CRDs
export GW=vX.Y.Z
kubectl get crd gateways.gateway.networking.k8s.io || \
  kubectl apply --server-side -f https://github.com/kubernetes-sigs/gateway-api/releases/download/$GW/standard-install.yaml
```

Deploy Bookinfo, put it in the mesh and add a waypoint:

```bash Bookinfo and the waypoint
kubectl apply -f samples/bookinfo/platform/kube/bookinfo.yaml
kubectl apply -f samples/bookinfo/platform/kube/bookinfo-versions.yaml
kubectl apply -f samples/bookinfo/gateway-api/bookinfo-gateway.yaml
kubectl label namespace default istio.io/dataplane-mode=ambient
istioctl waypoint apply -n default --enroll-namespace   # adds L7
```

The Helm way to install ambient:

```bash Install ambient with Helm
helm install istio-base istio/base -n istio-system --create-namespace
helm install istiod istio/istiod -n istio-system --set profile=ambient
helm install istio-cni istio/cni -n istio-system --set profile=ambient
helm install ztunnel istio/ztunnel -n istio-system
```

```yaml Strict mTLS and an L7 allow rule
apiVersion: security.istio.io/v1
kind: PeerAuthentication
metadata: {name: default, namespace: istio-system}
spec:
  mtls: {mode: STRICT}
---
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata: {name: reviews-get-only, namespace: default}
spec:
  targetRefs:                       # enforced by the waypoint (L7)
    - {kind: Service, group: "", name: reviews}
  action: ALLOW
  rules:
    - from:
        - source:
            principals: ["cluster.local/ns/default/sa/bookinfo-productpage"]
      to:
        - operation: {methods: ["GET"]}
```

```yaml Canary 90/10 with Gateway API
apiVersion: gateway.networking.k8s.io/v1
kind: HTTPRoute
metadata: {name: reviews, namespace: default}
spec:
  parentRefs:
    - {group: "", kind: Service, name: reviews, port: 9080}
  rules:
    - backendRefs:
        - {name: reviews-v1, port: 9080, weight: 90}
        - {name: reviews-v2, port: 9080, weight: 10}
```

```yaml The same with VirtualService, plus headers and retries
apiVersion: networking.istio.io/v1
kind: VirtualService
metadata: {name: reviews}
spec:
  hosts: [reviews]
  http:
    - match: [{headers: {end-user: {exact: jason}}}]
      route: [{destination: {host: reviews, subset: v2}}]
    - route:
        - {destination: {host: reviews, subset: v1}, weight: 90}
        - {destination: {host: reviews, subset: v2}, weight: 10}
      retries: {attempts: 3, perTryTimeout: 2s}
      timeout: 10s
---
apiVersion: networking.istio.io/v1
kind: DestinationRule
metadata: {name: reviews}
spec:
  host: reviews
  trafficPolicy:
    outlierDetection: {consecutive5xxErrors: 3, interval: 10s, baseEjectionTime: 30s}
  subsets:
    - {name: v1, labels: {version: v1}}
    - {name: v2, labels: {version: v2}}
```

```bash Diagnostics
istioctl analyze -A
istioctl proxy-status
istioctl ztunnel-config workloads
istioctl ztunnel-config certificates
```

Sidecar mode: label the namespace, then restart its pods so they get a sidecar:

```bash Sidecar injection
kubectl label namespace legacy istio-injection=enabled
kubectl rollout restart deploy -n legacy
```

Canary upgrade with Helm (week 21): upgrade the CRDs, install a second istiod revision beside the old one, then move the `default` tag to it and check:

```bash Canary upgrade
export NEW=1.32.1 REVISION=1-32-1
helm upgrade istio-base istio/base -n istio-system --version $NEW --wait
helm install istiod-$REVISION istio/istiod -n istio-system --version $NEW -f istiod-values.yaml --set revision=$REVISION --wait
istioctl tag set default --revision $REVISION --overwrite
istioctl tag list
```

## Gate: Secure mesh app
Deploy a multi-service app in the mesh with mTLS and an authorisation policy, canary a new version with weighted routing, and find and fix a broken mesh configuration using `istioctl`, all from manifests in git.

## Quiz: Check yourself
1. In ambient mode, what do you need for HTTP routing and L7 policy?
   - [x] A waypoint proxy
   - [ ] A sidecar in every Pod
   - [ ] Only ztunnel
   - [ ] A new CNI plugin
   Why: ztunnel handles L4 and mTLS; waypoints add L7 where you deploy them.
2. Which label turns on sidecar injection for a namespace?
   - [x] istio-injection=enabled
   - [ ] istio.io/dataplane-mode=ambient
   - [ ] mesh=on
   - [ ] sidecar.istio.io/inject=false
   Why: The ambient label is istio.io/dataplane-mode=ambient. Existing Pods need a restart to get a sidecar.
3. AuthorizationPolicy principals identify workloads by…
   - [x] Their ServiceAccount (SPIFFE identity)
   - [ ] Their Pod IP
   - [ ] Their node name
   - [ ] Their image tag
   Why: Identities come from certificates istiod issues per ServiceAccount, so they survive rescheduling.
4. Which command checks your mesh config for mistakes?
   - [x] istioctl analyze
   - [ ] istioctl install
   - [ ] kubectl explain
   - [ ] istioctl dashboard
   Why: analyze flags problems such as unlabelled namespaces, missing hosts and conflicting policies.

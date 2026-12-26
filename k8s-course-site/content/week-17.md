---
week: 17
phase: 5
title: Mesh security
short: Security
cluster: lab-kubeadm
branch: phase-05/week-17-security
summary: Verify mTLS between services. Write `PeerAuthentication` and `AuthorizationPolicy` resources, first at L4 using workload identity, then at L7 with a waypoint proxy. Prove a denied request is denied.
lede: This week you prove Bookinfo's traffic is encrypted and authenticated, then decide who may talk to whom: first by workload identity at L4 in ztunnel, then by method, path and token at L7 in a waypoint, with a test matrix that shows every denial.
links: isec authz mtls
---
Last week you built the mesh. This week you use it to decide **who may talk to whom**. The idea that matters most is the one from week 16: Istio has two layers. ztunnel checks *envelopes* (L4: who is calling, on which port). A waypoint reads *letters* (L7: HTTP method, path, headers, tokens). A rule enforced by ztunnel can only use envelope facts; a rule enforced by a waypoint can use letter facts too. Writing a rule for the wrong layer is the most common ambient mistake, so you'll make it on purpose once, and learn to recognise it from its symptoms.

What you need from earlier weeks: week 16's mesh (ambient install, Bookinfo enrolled in `default`, the `waypoint`, the `curl` clients), and ServiceAccounts from week 11.

:::note
**Version note.** This week uses Istio 1.32 and the `security.istio.io/v1` API. Command output formats (especially `istioctl ztunnel-config` and log lines) shift a little between releases; the meaning stays the same. Where this page isn't sure of the exact text, it says "roughly".
:::

### Test clients this week
- `curl` in namespace `default` (enrolled, ServiceAccount `curl`).
- `curl` in namespace `outside` (not enrolled).
- The ingress gateway, ServiceAccount `bookinfo-gateway-istio`.

If you rebuilt in week 16 and the `curl` clients are missing, re-create them:

```bash
kubectl apply -f ~/istio-1.32.*/samples/curl/curl.yaml
kubectl create ns outside
kubectl -n outside apply -f ~/istio-1.32.*/samples/curl/curl.yaml
```

### This week's git habit
- Work on the branch `phase-05/week-17-security`, created on Day 1.
- App policies go in `apps/bookinfo/policies/`; mesh-wide ones in `clusters/lab-kubeadm/istio/`; the test script in `drills/istio/`.
- Every day ends with a commit. Day 6 ends with a push, a pull request and a merge.

## Day 1: Verify mutual TLS, then require it
Goal: Show that mesh traffic is mutual TLS with real identities, and make plaintext from outside the mesh impossible.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (25 min)

#### What you proved last week, and the hole you left
On week 16 Day 3 you saw a ztunnel log line with `src.identity` and `dst.identity`: proof that two enrolled pods talked over mTLS, each knowing exactly who the other was. You also saw the hole: a pod in `outside`, which isn't in the mesh, could still call `productpage` in plain text. Today you close it.

#### How the badges work
Each enrolled workload has an **X.509 certificate**, the standard format for TLS certificates, issued by istiod's CA. Inside it, in a field called the **SAN** (Subject Alternative Name), is the SPIFFE ID: `spiffe://cluster.local/ns/default/sa/bookinfo-reviews`. Certificates are short-lived (about 24 hours by default) and ztunnel renews them automatically, so a stolen one is useless soon after.

When two enrolled pods talk, mTLS **always** happens in ambient mode. There's no setting to turn it off between enrolled pods, and you don't need one.

#### PeerAuthentication: the bouncer's rule about badges
So what's left to configure? The question is what an enrolled workload does when a connection arrives **without** a badge: plain text from a pod outside the mesh.

Think of a building with a door attendant:
- **PERMISSIVE** (the default): "Staff with badges, come in through the secure door. Visitors without badges, come in the side door." Mesh traffic is encrypted, but plain text is still let in. This default exists so you can move apps into the mesh gradually without breaking their old callers.
- **STRICT**: "Badges only." Plain-text connections are refused at the door.

That's what a **PeerAuthentication** object sets:

```yaml clusters/lab-kubeadm/istio/peerauthentication-strict.yaml, annotated
apiVersion: security.istio.io/v1
kind: PeerAuthentication
metadata:
  name: default              # by convention, the mesh-wide one is called "default"
  namespace: istio-system    # in Istio's root namespace = applies to the WHOLE mesh
spec:
  mtls:
    mode: STRICT             # enrolled workloads refuse plain text
```

Where you put it sets its reach:

| Where | Applies to |
|---|---|
| Namespace `istio-system` (the root namespace), no selector | Every enrolled workload in the mesh |
| Any other namespace, no selector | Workloads in that namespace |
| With `selector.matchLabels` | Only matching workloads |

The narrowest one wins. In sidecar mode you can also set the mode per port; in ambient mode **port-level settings are not supported**, so keep to whole workloads.

#### What a refusal looks like
This difference will matter all week. When ztunnel refuses a connection, it **resets** it. There's no HTTP response at all, because HTTP never started. `curl` reports something like `curl: (56) Recv failure: Connection reset by peer`, and `-w '%{http_code}'` prints `000` ("no status received"). Compare a **403**: that's an HTTP answer, meaning a proxy that *reads HTTP* received the request and said no. Reset = refused at the door (L4). 403 = refused at the desk (L7).

#### Who isn't affected
The ingress gateway is an Envoy proxy that speaks HBONE with its own Istio certificate (ServiceAccount `bookinfo-gateway-istio`), so it's "staff with a badge": STRICT doesn't affect it. Your browser talks plain HTTP to the *gateway*, which is fine: STRICT is about what *enrolled workloads* accept.

#### Words you just met
| Word | Plain meaning |
|---|---|
| X.509 certificate | The standard file format for TLS certificates |
| SAN | Field in a certificate listing the names it's valid for; Istio puts the SPIFFE ID here |
| PeerAuthentication | Istio object that sets whether enrolled workloads accept plain text |
| PERMISSIVE / STRICT | Accept mTLS and plain text / accept mTLS only |
| Root namespace | `istio-system`; mesh-wide Istio policies live here |
| Connection reset | The connection is torn down before any HTTP response (`curl` exit 56, code `000`) |

### Do
1. **Start the branch and check your clients:**
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-05/week-17-security
   mkdir -p apps/bookinfo/policies drills/istio
   kubectl config use-context lab-kubeadm
   kubectl get pods -n default -l app=curl; kubectl get pods -n outside
   ```
   You should see one `curl` pod `Running` in each namespace. If not, see "Test clients this week" above.

2. **Look at the identities ztunnel holds:**
   ```bash
   istioctl ztunnel-config certificates | head -20
   istioctl ztunnel-config workloads | grep -E 'NAMESPACE|default|outside'
   ```
   You should see a `Leaf` certificate for each ServiceAccount in `default` (`bookinfo-details`, `bookinfo-productpage`, `bookinfo-ratings`, `bookinfo-reviews`, `curl`), and the workloads list showing `default` pods as `HBONE` and the `outside` curl pod as `TCP`. Name each ServiceAccount out loud and say which pod uses it.

3. **Generate traffic from the enrolled client and find both identities:**
   ```bash
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://ratings:9080/ratings/1
   kubectl -n istio-system logs -l app=ztunnel --since=1m --prefix | grep ratings | tail -2
   ```
   `-l app=ztunnel` reads every ztunnel pod, so you don't miss the node that handled it. You should see `200`, then a line with `src.identity="spiffe://cluster.local/ns/default/sa/curl"` (or `.../sa/waypoint`, since the namespace has a waypoint: the waypoint is in the middle) and `dst.identity="spiffe://cluster.local/ns/default/sa/bookinfo-ratings"`.

4. **Call from outside, then require mTLS mesh-wide:**
   ```bash
   kubectl -n outside exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' -m 5 http://ratings.default:9080/ratings/1
   ```
   You should see `200`: plain text, allowed by PERMISSIVE. Now type the annotated PeerAuthentication above into `clusters/lab-kubeadm/istio/peerauthentication-strict.yaml` and apply it:
   ```bash
   kubectl apply -f clusters/lab-kubeadm/istio/peerauthentication-strict.yaml
   kubectl -n outside exec deploy/curl -- curl -sS -o /dev/null -w '%{http_code}\n' -m 5 http://ratings.default:9080/ratings/1
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://ratings:9080/ratings/1
   ```
   `-sS` keeps `curl` quiet but still shows errors. You should see:
   ```text Expected output, roughly
   curl: (56) Recv failure: Connection reset by peer
   000
   command terminated with exit code 56
   200
   ```
   The outside client was refused at the door: no HTTP status, `000`, exit code 56. The enrolled client still gets `200`. If the outside call still returns `200`, give it a few seconds for the policy to reach the ztunnels, then check your object exists in `istio-system`:
   ```bash
   kubectl get peerauthentication -A
   ```

5. **Check the front door still works** (the gateway has a badge):
   ```bash
   GWIP=$(kubectl get svc bookinfo-gateway-istio -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
   curl -s -o /dev/null -w '%{http_code}\n' http://$GWIP/productpage
   ```
   You should see `200`.

6. **Read the refusal, and learn the two kinds of "no".** Step 4 was your break: a plain-text client refused by STRICT. You'll meet the other kind of refusal, the 403, on Day 3. Write the difference in `notes/week-17.md` now, so you can recognise each from its symptoms:
   - reset: `000`, exit 56, nothing in the waypoint access log, a refusal in the ztunnel log;
   - 403: a real HTTP status, a body like `RBAC: access denied`, a line in the waypoint access log.

   Find the refusal in ztunnel's log:
   ```bash
   kubectl -n istio-system logs -l app=ztunnel --since=2m --prefix | grep -i -E 'error|denied|reset|plaintext' | tail -3
   ```
   The exact wording varies by release; look for a line about the connection to `ratings` from the `outside` pod's address being rejected. If you find nothing, that's worth writing down too: the client error is often the clearest evidence.

7. **Commit:**
   ```bash
   git add . && git commit -m "feat: mesh-wide strict mtls"
   ```

### Check yourself
:::details In ambient mode, is traffic between two enrolled pods encrypted under `PERMISSIVE`?
Yes. Between enrolled pods ztunnel always uses mTLS. PERMISSIVE only means plain text from outside the mesh is *also* accepted.
:::

:::details What does `STRICT` change, and for whom?
Enrolled workloads (the receivers) stop accepting plain-text connections. It affects clients outside the mesh; enrolled pods and Istio gateways already use mTLS, so they see no change.
:::

:::details How does the outside client's failure look different from an HTTP 403?
A STRICT refusal is a connection reset: `curl` exits 56, `%{http_code}` is `000`, there's no HTTP response. A 403 is an HTTP response from a proxy that read the request and denied it.
:::

:::details Where would you put a PeerAuthentication that only applies to the `default` namespace?
In namespace `default`, with no selector. The namespace one overrides the mesh-wide one for that namespace.
:::

Docs: mtls isec pa

## Day 2: L4 authorisation with workload identity
Goal: Allow only the ingress gateway to reach `productpage`, enforced by ztunnel, and prove everything else is denied.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (30 min)

#### From "who are you?" to "are you allowed?"
Day 1 was **authentication**: proving who is calling (the badge). Today is **authorisation**: deciding whether that caller may do this. Istio's object for it is the **AuthorizationPolicy**. It's like a guest list on a door: "for this destination, these callers may come in".

#### The parts of a policy
```yaml apps/bookinfo/policies/productpage-l4.yaml, annotated
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: productpage-ztunnel
  namespace: default
spec:
  selector:                    # WHICH workloads this protects: pods with these labels.
    matchLabels:               # A selector means ztunnel enforces it (L4).
      app: productpage
  action: ALLOW                # ALLOW, DENY, AUDIT or CUSTOM
  rules:                       # a list; matching ANY rule counts as a match
    - from:                    # who is calling...
        - source:
            principals:        # ...by verified identity: the SPIFFE ID without "spiffe://"
              - cluster.local/ns/default/sa/bookinfo-gateway-istio
      # optional "to:" (ports, or at L7 methods/paths) and "when:" (extra conditions)
```

A **principal** is a workload identity written as `<trust domain>/ns/<namespace>/sa/<serviceaccount>`. It comes from the mTLS certificate, so it can't be faked by changing an IP or a label.

#### How Istio decides
For each incoming connection (or request), the enforcing proxy works through the policies that apply to the destination:

```text Decision order
1. Any CUSTOM policy (an external checker) says deny?     → DENY
2. Any DENY policy matches?                               → DENY
3. No ALLOW policies apply to this workload at all?       → ALLOW
4. Any ALLOW policy matches?                              → ALLOW
5. Otherwise                                              → DENY
```

Step 3 is the surprising one. With **no** ALLOW policies, everything is allowed. The moment you add **one** ALLOW policy to a workload, everything that doesn't match it is denied. Adding an allow rule quietly creates a deny for everyone else. DENY always beats ALLOW.

#### Which proxy enforces it? It depends on how you attach it
This is the core rule for ambient, and the cause of most confusion:

| Attached with | Enforced by | Can use |
|---|---|---|
| `selector` (or nothing: the whole namespace) | **ztunnel** at the destination | L4 only: `principals`, `namespaces`, `ipBlocks`, `ports` |
| `targetRefs` to a Service or Gateway | the **waypoint** (Day 3) | L4 and L7: plus `methods`, `paths`, `hosts`, `headers`, JWT claims |

ztunnel never reads HTTP. So what if you put an HTTP field, like `methods: ["GET"]`, in a selector policy? ztunnel can't evaluate it, so it **fails safe**: for an ALLOW policy, a rule containing it simply never matches. That can lock everyone out. Step 6 shows you.

#### What a ztunnel denial looks like
ztunnel works at L4, so it denies by refusing or resetting the connection. What the original client then sees depends on who was talking to ztunnel:
- A **pod calling directly**, like `curl`, sees a reset: `000`, exit code 56.
- A **proxy in the middle**, like the ingress gateway, gets the reset itself, and answers *its* client with an HTTP error, usually **503** ("upstream connect error or disconnect/reset before headers").

So `000` from a pod, or `503` through a gateway, both point at an L4 refusal. A `403` (Day 3) points at L7.

#### Why only the gateway?
`productpage` is the website's front page. Nothing inside the mesh needs to call it except the ingress gateway, so the safest policy is "only the gateway". That's the idea of **least privilege**: allow exactly the calls the app needs.

#### Today, without the waypoint
To see pure L4 behaviour first, you take `default` off its waypoint for today (the waypoint itself stays). With a waypoint in the path, ztunnel sees the *waypoint* as the caller, which is tomorrow's twist.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Authentication / authorisation | Proving who you are / deciding what you may do |
| AuthorizationPolicy | Istio's guest list for a workload or Service |
| Principal | A verified workload identity: `cluster.local/ns/<ns>/sa/<sa>` |
| `selector` / `targetRefs` | Attach a policy to pods by label (ztunnel) / to a Service or Gateway (waypoint) |
| Fail safe | When a rule can't be evaluated, treat it in the more restrictive way |
| Least privilege | Allow only the access that's actually needed |

### Do
1. **Take `default` off the waypoint for today:**
   ```bash
   kubectl label ns default istio.io/use-waypoint-
   istioctl ztunnel-config workloads | grep -E 'NAMESPACE|default' | head -4
   ```
   You should see `None` in the WAYPOINT column. The waypoint pod is still running; it's just not used.

2. **Write the test matrix first**, so you prove allows and denials the same way every time. Type it:
   ```bash drills/istio/matrix.sh
   #!/bin/bash
   # Prints the HTTP status for each client -> target. 000 = no HTTP answer (connection reset or timeout).
   GWIP=$(kubectl get svc bookinfo-gateway-istio -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
   t() {
     local r
     r=$(eval "$2" 2>/dev/null)       # curl prints 000 itself on a reset; hide kubectl's error text
     printf '%-28s %s\n' "$1" "${r:-000}"
   }
   t "gateway -> productpage"  "curl -s -o /dev/null -w '%{http_code}' -m 5 http://$GWIP/productpage"
   t "curl -> productpage"     "kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}' -m 5 http://productpage:9080/productpage"
   t "curl -> ratings"         "kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}' -m 5 http://ratings:9080/ratings/1"
   t "curl -> ratings DELETE"  "kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}' -m 5 -X DELETE http://ratings:9080/ratings/1"
   t "outside -> productpage"  "kubectl -n outside exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}' -m 5 http://productpage.default:9080/productpage"
   ```
   `-m 5` gives up after 5 seconds, so a hanging call can't stall the script. `${r:-000}` prints `000` if nothing came back at all. Run it before any policy:
   ```bash
   chmod +x drills/istio/matrix.sh && drills/istio/matrix.sh
   ```
   ```text Expected output, roughly
   gateway -> productpage       200
   curl -> productpage          200
   curl -> ratings              200
   curl -> ratings DELETE       404
   outside -> productpage       000
   ```
   `outside` is `000` because of yesterday's STRICT. `ratings` has no DELETE handler, so the app itself answers with a 4xx (404 or 405, depending on the Bookinfo version). That's still an *answer from the app*, which is what this line checks. Save this output as your baseline:
   ```bash
   drills/istio/matrix.sh > drills/istio/matrix-baseline.txt
   ```

3. **Allow only the gateway to reach productpage.** Type the annotated `productpage-l4.yaml` above, apply it, and run the matrix:
   ```bash
   kubectl apply -f apps/bookinfo/policies/productpage-l4.yaml
   drills/istio/matrix.sh
   ```
   You should see:
   ```text Expected output, roughly
   gateway -> productpage       200
   curl -> productpage          000
   curl -> ratings              200
   curl -> ratings DELETE       404
   outside -> productpage       000
   ```
   Read each line: the gateway's principal matches the ALLOW rule. `curl`'s doesn't, and since productpage now has an ALLOW policy, anything not on the list is denied: reset, `000`. `ratings` has no policy, so it's untouched. Open the product page in the browser: still complete, because productpage's own outgoing calls to `details` and `reviews` aren't affected.

4. **Find the denial in ztunnel's log:**
   ```bash
   kubectl -n istio-system logs -l app=ztunnel --since=2m --prefix | grep -i -E 'denied|deny|rbac' | tail -3
   ```
   You should see something like `... error access connection complete src.identity="spiffe://cluster.local/ns/default/sa/curl" dst.service="productpage..." ... error="connection closed due to policy rejection: allow policies exist, but none allowed"` (wording varies). It names both identities and the reason: exactly what the decision order above predicts.

5. **Protect `ratings`, first with DENY, then with ALLOW.** Only `reviews` should ever call `ratings`. First a DENY policy that blocks just the `curl` client:
   ```yaml apps/bookinfo/policies/ratings-deny-curl.yaml
   apiVersion: security.istio.io/v1
   kind: AuthorizationPolicy
   metadata:
     name: ratings-deny-curl
     namespace: default
   spec:
     selector:
       matchLabels: {app: ratings}
     action: DENY
     rules:
       - from:
           - source:
               principals: ["cluster.local/ns/default/sa/curl"]
   ```
   Apply it and run the matrix:
   ```bash
   kubectl apply -f apps/bookinfo/policies/ratings-deny-curl.yaml
   drills/istio/matrix.sh
   ```
   `curl -> ratings` (and its DELETE) become `000`; everything else is unchanged, and the product page still shows stars because `reviews` isn't denied. A DENY list blocks named callers and lets everyone else in, which isn't least privilege. Replace it with an ALLOW list:
   ```bash
   kubectl delete -f apps/bookinfo/policies/ratings-deny-curl.yaml && rm apps/bookinfo/policies/ratings-deny-curl.yaml
   ```
   Now write `apps/bookinfo/policies/ratings-l4.yaml` yourself: an ALLOW policy selecting `app: ratings` that admits only `cluster.local/ns/default/sa/bookinfo-reviews`. Then apply it, run the matrix and reload the product page a few times:
   ```bash
   kubectl apply -f apps/bookinfo/policies/ratings-l4.yaml
   drills/istio/matrix.sh
   ```
   Explain every line of your policy in `notes/week-17.md`. (Answer below.)

   Why not "DENY namespace `outside`"? Because `namespaces` and `principals` come from the mTLS certificate. A plain-text client has no certificate, so such a rule can never match it. STRICT mTLS is what keeps non-mesh clients out.

6. **Break it: put an HTTP rule in an L4 policy.** Edit `productpage-l4.yaml` and add a `to:` block under the rule, at the same indent as `from:`:
   ```yaml
       - from:
           - source:
               principals:
                 - cluster.local/ns/default/sa/bookinfo-gateway-istio
         to:
           - operation:
               methods: ["GET"]       # an HTTP fact: ztunnel can't see this
   ```
   Apply and run the matrix and `istioctl analyze`:
   ```bash
   kubectl apply -f apps/bookinfo/policies/productpage-l4.yaml
   drills/istio/matrix.sh
   istioctl analyze -n default
   ```
   You should see `gateway -> productpage` change from `200` to **503**. ztunnel can't evaluate `methods`, so the ALLOW rule never matches, and productpage is left with an ALLOW policy that matches nobody: everyone is denied, the gateway included. The gateway got a reset from ztunnel and turned it into a 503 for you. `istioctl analyze` may warn about an HTTP attribute in a policy ztunnel enforces, depending on your release; if it says nothing, the symptom (a 503 from a caller that's on the list) is your clue. Remove the `to:` block, re-apply, and check the gateway is back to `200`.

7. **Commit the policies and the matrix:**
   ```bash
   git add . && git commit -m "feat: L4 authorisation policies and test matrix"
   ```

:::details Reference solution: ratings-l4.yaml (write yours first)
```yaml apps/bookinfo/policies/ratings-l4.yaml
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: ratings-from-reviews
  namespace: default
spec:
  selector:
    matchLabels: {app: ratings}
  action: ALLOW
  rules:
    - from:
        - source:
            principals:
              - cluster.local/ns/default/sa/bookinfo-reviews
```
Matrix afterwards: gateway 200, `curl -> productpage` 000, `curl -> ratings` 000 (and DELETE 000), outside 000. The product page still shows stars, because `reviews-v2` and `-v3` run as `bookinfo-reviews`.
:::

### Check yourself
:::details With one ALLOW policy on a workload, what happens to requests that match no rule?
They're denied. Without any ALLOW policy everything is allowed; once one exists, only matching callers get in.
:::

:::details Why does a `methods` rule in a selector-based policy lock everyone out?
A selector policy is enforced by ztunnel, which can't see HTTP methods. The rule can't be evaluated, so it fails safe and never matches. An ALLOW policy whose only rule never matches denies everyone.
:::

:::details `curl` got `000` but the gateway got `503` for the same kind of denial. Why the difference?
Both were refused by ztunnel at L4. `curl` talked straight to productpage, so it saw the reset itself. The gateway is an HTTP proxy in the middle: it received the reset and replied to its own client with a 503.
:::

:::details Why can't a DENY rule on `namespaces: ["outside"]` block a plain-text client?
`namespaces` and `principals` are read from the client's mTLS certificate. A plain-text client has none, so the rule can't match. STRICT PeerAuthentication is the tool for non-mesh clients.
:::

Docs: authz authzl4 ambsec

## Day 3: L7 authorisation with a waypoint
Goal: Enforce method and path rules on `productpage` through the waypoint, and keep the L4 policy consistent with the new hop.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (30 min)

#### Rules that need to read the letter
Yesterday's policies could only say *who* may connect. Today you want rules like "`curl` may only `GET`, and only `/productpage` and `/static/*`". Methods and paths are inside the HTTP letter, so only the waypoint can enforce them. You attach such a policy with **`targetRefs`**, pointing at the Service (or at the waypoint Gateway itself) instead of at pod labels:

```yaml apps/bookinfo/policies/productpage-l7.yaml, annotated
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: productpage-waypoint
  namespace: default
spec:
  targetRefs:                  # attach to a Service → enforced by that Service's waypoint
    - kind: Service
      group: ""                # core API group
      name: productpage
  action: ALLOW
  rules:
    - from:
        - source:
            principals:        # the ORIGINAL caller: the waypoint knows who started the request
              - cluster.local/ns/default/sa/curl
      to:
        - operation:
            methods: ["GET"]                        # L7 facts: fine here
            paths: ["/productpage", "/static/*"]    # "*" works at the start or end of a path
```

#### The twist: who does the destination's ztunnel see?
Put the waypoint back in the path and look at the hops again:

```text curl → productpage, with the waypoint
curl ──hop 1──▶ waypoint ──hop 2──▶ ztunnel at productpage ──▶ productpage
     mTLS as "curl"         mTLS as "waypoint"
     waypoint checks L7:    ztunnel checks L4:
     productpage-l7         productpage-l4 (selector)
```

Each hop is its own mTLS connection. On hop 2 the *waypoint* is the client, so the destination's ztunnel sees the principal `cluster.local/ns/default/sa/waypoint`, not `curl`. Yesterday's L4 policy only lists the gateway, so ztunnel will refuse the waypoint, and the L7 policy never gets a chance to say yes.

The fix is a division of labour:
- **L4 policy (ztunnel):** allow the waypoint's identity (plus anyone who arrives *without* going through the waypoint, like the ingress gateway).
- **L7 policy (waypoint):** check the original caller, and the method and path.

The same applies to *every* L4 ALLOW policy in a namespace with a waypoint, including yesterday's `ratings` one. You'll see that break and fix it in step 2.

#### The ingress gateway skips the waypoint
By default, the ingress gateway sends traffic straight to the destination's ztunnel without going through the waypoint: it's already a full L7 proxy itself. So `gateway → productpage` is still checked only by the L4 policy. If you want waypoint rules to apply to ingress traffic too, label the Service `istio.io/ingress-use-waypoint=true`. You won't today.

#### Three kinds of "no", and what each means
| What the client sees | Who said no | Where to look |
|---|---|---|
| `000`, exit 56 (reset) | ztunnel, to a pod calling it directly | ztunnel log |
| `503` | ztunnel refused a *proxy* (gateway or waypoint), which then answered with 503 | ztunnel log, plus the proxy's access log showing a 503 |
| `403` with body `RBAC: access denied` | a waypoint's L7 policy | waypoint access log (`rbac_access_denied...`) |

Learn this table; it makes Day 5's debugging quick.

#### Words you just met
| Word | Plain meaning |
|---|---|
| `targetRefs` | Attach a policy to a Service or Gateway; in ambient, the waypoint enforces it |
| Original caller | The workload that started the request, which the waypoint sees on hop 1 |
| `istio.io/ingress-use-waypoint` | Service label making ingress traffic go through its waypoint |
| `RBAC: access denied` | The body of a 403 from Envoy's authorisation filter (RBAC = role-based access control) |

### Do
1. **Put the namespace back on its waypoint:**
   ```bash
   kubectl label ns default istio.io/use-waypoint=waypoint
   istioctl waypoint list -n default
   drills/istio/matrix.sh
   ```
   You should see:
   ```text Expected output, roughly
   gateway -> productpage       200
   curl -> productpage          503
   curl -> ratings              503
   curl -> ratings DELETE       503
   outside -> productpage       000
   ```
   Read it with the table above. `curl -> productpage` is now **503**, not `000`: `curl` reached the waypoint fine, but productpage's ztunnel refused the waypoint (not on its list), so the waypoint answered 503. The `ratings` lines are the same story. The gateway still works because it skips the waypoint.

2. **See the same trap break a real feature.** In a browser, open the product page through the gateway, click **Sign in**, and log in as `jason` (any password). Week 16's header route sends Jason to `reviews-v2`, which calls `ratings`. You should see "Ratings service is currently unavailable" where the black stars should be. Why: `reviews → ratings` now goes through the waypoint, and `ratings-from-reviews` only allows `bookinfo-reviews`, not the waypoint.

   Fix both L4 policies by adding the waypoint's principal. In `productpage-l4.yaml` and `ratings-l4.yaml`, add a second entry under `principals:`:
   ```yaml
               - cluster.local/ns/default/sa/waypoint
   ```
   Apply both, reload Jason's page (black stars back) and run the matrix:
   ```bash
   kubectl apply -f apps/bookinfo/policies/productpage-l4.yaml -f apps/bookinfo/policies/ratings-l4.yaml
   drills/istio/matrix.sh
   ```
   `curl -> productpage` is `200` again.

   Notice what you just did to `ratings`: at L4 it now admits *anything* that came through the waypoint. The "only reviews may call ratings" check has to move to L7. Write `apps/bookinfo/policies/ratings-l7.yaml` yourself: `targetRefs` to Service `ratings`, ALLOW principal `cluster.local/ns/default/sa/bookinfo-reviews`. Apply it and run the matrix:
   ```bash
   kubectl apply -f apps/bookinfo/policies/ratings-l7.yaml
   drills/istio/matrix.sh
   ```
   `curl -> ratings` should now be **403**, and Jason still sees stars. (Answer below.)

3. **Restrict productpage by method.** Type the annotated `productpage-l7.yaml` above, but for now without the `paths:` line. Apply and test:
   ```bash
   kubectl apply -f apps/bookinfo/policies/productpage-l7.yaml
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://productpage:9080/productpage
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' -X DELETE http://productpage:9080/productpage
   kubectl exec deploy/curl -- curl -s -X DELETE http://productpage:9080/productpage; echo
   ```
   You should see `200`, then `403`, then the body `RBAC: access denied`. A real HTTP answer: the waypoint read the method and said no. Add this line to `matrix.sh` so the matrix tests it from now on:
   ```bash
   t "curl -> productpage DELETE" "kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}' -m 5 -X DELETE http://productpage:9080/productpage"
   ```

4. **Restrict by path too.** Add the `paths:` line, apply, and show that a GET on another path is now denied:
   ```bash
   kubectl apply -f apps/bookinfo/policies/productpage-l7.yaml
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://productpage:9080/productpage        # 200
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://productpage:9080/api/v1/products    # 403
   ```
   Check the browser still loads the page through the gateway. It does, because gateway traffic skips the waypoint (and its L4 policy allows the gateway).

5. **Read the decision in the waypoint's log:**
   ```bash
   kubectl logs deploy/waypoint --tail=30 | grep ' 403 '
   ```
   You should see lines like:
   ```text Expected output, roughly
   [2026-12-17T11:02:41.906Z] "GET /api/v1/products HTTP/1.1" 403 - rbac_access_denied_matched_policy[none] - "-" 0 19 0 - "-" "curl/8.x" ... "productpage:9080" "-" ...
   ```
   `rbac_access_denied_matched_policy[none]` means "ALLOW policies exist and none matched". A DENY policy match would name the policy instead.

6. **Break it: forget the waypoint's identity.** Remove the `.../sa/waypoint` line from `productpage-l4.yaml`, apply, and run the matrix:
   ```bash
   kubectl apply -f apps/bookinfo/policies/productpage-l4.yaml
   drills/istio/matrix.sh
   ```
   `curl -> productpage` is `503` and `curl -> productpage DELETE` is also `503`, not `403`. The request is refused at ztunnel before the L7 policy can even judge it, so your carefully written method rule never runs. In `notes/week-17.md`, write how you'd recognise this from symptoms alone: **a caller you allowed at L7 gets 503 instead of 200 (or 403), and the waypoint log shows a 503 with an upstream reset**. Put the line back and re-apply.

7. **Commit:**
   ```bash
   git add . && git commit -m "feat: L7 authorisation through the waypoint"
   ```

:::details Reference solution (write yours first)
```yaml apps/bookinfo/policies/productpage-l4.yaml (updated)
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: productpage-ztunnel
  namespace: default
spec:
  selector:
    matchLabels:
      app: productpage
  action: ALLOW
  rules:
    - from:
        - source:
            principals:
              - cluster.local/ns/default/sa/bookinfo-gateway-istio
              - cluster.local/ns/default/sa/waypoint
```
```yaml apps/bookinfo/policies/ratings-l7.yaml
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: ratings-waypoint
  namespace: default
spec:
  targetRefs:
    - kind: Service
      group: ""
      name: ratings
  action: ALLOW
  rules:
    - from:
        - source:
            principals:
              - cluster.local/ns/default/sa/bookinfo-reviews
```
`ratings-l4.yaml` keeps its `bookinfo-reviews` principal and gains `cluster.local/ns/default/sa/waypoint`. `productpage-l7.yaml` is the annotated version in Learn.
:::

### Check yourself
:::details Which component enforces a policy with `targetRefs` to a Service, and which enforces one with a `selector`?
`targetRefs` to a Service: that Service's waypoint (L7 possible). `selector`: ztunnel at the destination (L4 only).
:::

:::details Why must the L4 policy allow the waypoint's identity?
With a waypoint in the path, the last hop into the destination comes from the waypoint, so the destination's ztunnel sees the principal `.../sa/waypoint`. If that's not allowed, ztunnel refuses every request that came through the waypoint.
:::

:::details Once the L4 policy allows the waypoint, where does the "who is the original caller" check go?
Into an L7 policy with `targetRefs`, enforced by the waypoint, which still sees the original caller's identity on its incoming hop.
:::

:::details How do you tell an L7 denial from an L4 denial by the response alone?
L7: HTTP 403 with body `RBAC: access denied`. L4: a reset (`000`) if the client talked to ztunnel directly, or a 503 if a proxy (gateway or waypoint) was in the middle.
:::

:::details Why does the browser still get the product page when `curl` gets 403 on other paths?
The ingress gateway sends traffic directly to productpage, skipping the waypoint, so the L7 policy doesn't apply to it. Only the L4 policy, which allows the gateway, does.
:::

Docs: authz wp ambsec

## Day 4: Default deny and end-user authentication
Goal: Lock the namespace down to an explicit allow list, and require a valid JWT for one path.

:::note
**Outside reading needed today: none.** Step 4 downloads Istio's sample JWT files from Istio's GitHub repository with `curl`; you don't need to read anything there. If the URLs return `404`, your release's branch name differs: replace `release-1.32` with your Istio minor version.
:::

### Learn (35 min)

#### Default deny: start from "no", then open doors
So far you've protected two workloads one at a time. Anything you forgot (`details`, `reviews`) is still wide open. The safer pattern is the one you used with NetworkPolicy in week 5: **deny by default, then allow each needed path**. In Istio that's an "allow nothing" policy:

```yaml apps/bookinfo/policies/allow-nothing.yaml, annotated
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: allow-nothing
  namespace: default    # no selector, no targetRefs: every workload in this namespace
spec: {}                # action defaults to ALLOW; no rules = matches nothing
```

How does "ALLOW with no rules" deny anything? Recall step 3 of the decision order: *if no ALLOW policies apply, allow everything*. This policy makes sure every workload has at least one ALLOW policy, and since it matches nothing, only *your other* ALLOW policies can let anything in. A workload that already has its own ALLOW list (productpage, ratings) doesn't change at all. A workload with none (`details`, `reviews`) goes from "open to everyone" to "closed to everyone".

#### Writing the allow list: one arrow at a time
Draw the calls Bookinfo actually needs, then add one allow per arrow. With a waypoint in the namespace, each arrow that passes through it needs **two** allows: L4 at the destination for the waypoint, and L7 at the waypoint for the original caller.

```text The intended matrix
                         via waypoint?   L4 allow (ztunnel)        L7 allow (waypoint)
gateway  → productpage   no              bookinfo-gateway-istio    (none needed)
curl     → productpage   yes             waypoint                  curl, GET, 2 paths   (Day 3)
productpage → details    yes             waypoint                  bookinfo-productpage
productpage → reviews    yes             waypoint                  bookinfo-productpage
reviews  → ratings       yes             waypoint (+ reviews)      bookinfo-reviews     (Day 3)
anything else                            denied
```

A neat way to do the "L4: allow the waypoint" column for every workload at once is a single namespace-wide policy with no selector, allowing the waypoint's principal.

#### End users: who is the *person*?
Everything so far identifies **workloads**. Sometimes you also care about the **user** behind a request. The common way to carry that is a **JWT** (JSON Web Token, said "jot"): a small signed document in the HTTP header `Authorization: Bearer <token>`, issued by a login service. It contains **claims** such as `iss` (the issuer: who signed it) and `sub` (the subject: who it's about). Anyone can check its signature using the issuer's public keys, published as a **JWKS** (JSON Web Key Set) at a URL.

Istio splits the job in two:
- **RequestAuthentication** says which issuers to trust and where their keys are. It **validates** tokens: a *bad* token gets `401`. But a request with **no token** is let through; RequestAuthentication doesn't require one.
- **AuthorizationPolicy** with `requestPrincipals` **requires** one. A request principal is `<iss>/<sub>` from a valid token. `requestPrincipals: ["*"]` means "any valid token".

```yaml apps/bookinfo/policies/productpage-jwt.yaml, annotated
apiVersion: security.istio.io/v1
kind: RequestAuthentication
metadata:
  name: productpage-jwt
  namespace: default
spec:
  targetRefs:                          # validated at productpage's waypoint
    - kind: Service
      group: ""
      name: productpage
  jwtRules:
    - issuer: "testing@secure.istio.io"     # trust tokens whose iss claim is this...
      jwksUri: "https://raw.githubusercontent.com/istio/istio/release-1.32/security/tools/jwt/samples/jwks.json"
                                            # ...signed by a key from this key set
```

Istio's repository has a test issuer, its key set and a ready-made token (`demo.jwt`) for exactly this exercise. Its issuer and subject are both `testing@secure.istio.io`, so its request principal is `testing@secure.istio.io/testing@secure.istio.io`.

#### `principals` versus `requestPrincipals`
| Field | Identifies | Comes from | Checked by |
|---|---|---|---|
| `principals` | the calling **workload** | its mTLS certificate | ztunnel or waypoint |
| `requestPrincipals` | the **end user** | a validated JWT | waypoint only (it's HTTP) |

#### Words you just met
| Word | Plain meaning |
|---|---|
| Allow-nothing policy | `spec: {}`: an ALLOW policy that matches nothing, making the namespace default-deny |
| JWT | A signed token carrying claims about a user, sent as `Authorization: Bearer ...` |
| Claim | A field in a JWT, like `iss` (issuer) or `sub` (subject) |
| JWKS | The issuer's public keys, published at a URL, used to check signatures |
| RequestAuthentication | Validates JWTs; rejects bad ones (401) but not missing ones |
| Request principal | `<iss>/<sub>` from a valid JWT |

### Do
1. **Write the intended matrix** (the table above, in your own words) into `notes/week-17.md`. Then add two lines to `drills/istio/matrix.sh`, so you can see the services you haven't protected yet:
   ```bash
   t "curl -> details"         "kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}' -m 5 http://details:9080/details/0"
   t "curl -> reviews"         "kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}' -m 5 http://reviews:9080/reviews/0"
   ```
   Run the matrix: both new lines are `200`. Anyone in the mesh can call them. That's what you're about to fix.

2. **Apply allow-nothing and see what breaks.** Type the annotated file above and apply it:
   ```bash
   kubectl apply -f apps/bookinfo/policies/allow-nothing.yaml
   drills/istio/matrix.sh
   ```
   You should see `curl -> details` and `curl -> reviews` turn to `503` (their ztunnels now refuse the waypoint). The other lines don't change, because productpage and ratings already had ALLOW lists. Now open the product page in the browser: it loads (the gateway is allowed), but shows **"Error fetching product details"** and **"Sorry, product reviews are currently unavailable"**. productpage's own calls to `details` and `reviews` are refused. That's default deny working, with two arrows still to open.

3. **Open the arrows, one at a time.** First the L4 column for every workload at once:
   ```yaml apps/bookinfo/policies/allow-waypoint-l4.yaml
   apiVersion: security.istio.io/v1
   kind: AuthorizationPolicy
   metadata:
     name: allow-from-waypoint
     namespace: default
   spec:                      # no selector: every workload in the namespace, enforced by ztunnel
     action: ALLOW
     rules:
       - from:
           - source:
               principals: ["cluster.local/ns/default/sa/waypoint"]
   ```
   Apply it and reload the page:
   ```bash
   kubectl apply -f apps/bookinfo/policies/allow-waypoint-l4.yaml
   ```
   Depending on your release, details and reviews either come back already, or still fail because the waypoint also applies the namespace-wide `allow-nothing`. Either way, finish the L7 column so the rules say exactly what you mean: write `details-l7.yaml` and `reviews-l7.yaml`, each with `targetRefs` to its Service and an ALLOW for `cluster.local/ns/default/sa/bookinfo-productpage`. (Answer below.) After each one, reload the page and run the matrix. Keep going until:
   - the page renders fully, including Jason's black stars when logged in;
   - `curl -> details` and `curl -> reviews` are `403` (refused at L7, because `curl` isn't on their lists).

   If the page renders but a panel is missing, you've missed an arrow. The waypoint log shows which Service got the refusal:
   ```bash
   kubectl logs deploy/waypoint --tail=20 | grep -E ' 403 | 503 '
   ```

4. **Add JWT validation on productpage.** Type the annotated `productpage-jwt.yaml`, apply it, and fetch the demo token onto the host:
   ```bash
   kubectl apply -f apps/bookinfo/policies/productpage-jwt.yaml
   TOKEN=$(curl -s https://raw.githubusercontent.com/istio/istio/release-1.32/security/tools/jwt/samples/demo.jwt)
   echo "$TOKEN" | cut -d. -f2 | base64 -d 2>/dev/null; echo
   ```
   A JWT is three base64 parts separated by dots: header, claims, signature. The `cut ... | base64 -d` prints the middle part, roughly `{"exp":4685989700,"foo":"bar","iat":1532389700,"iss":"testing@secure.istio.io","sub":"testing@secure.istio.io"}`. (If it prints a partial line, that's base64 padding; the readable part is enough.) Now test three cases. Note the header is spelled `Authorization`, American spelling: HTTP header names are fixed, and a misspelled one is simply ignored.
   ```bash
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer bad" http://productpage:9080/productpage
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $TOKEN" http://productpage:9080/productpage
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://productpage:9080/productpage
   ```
   You should see `401` (a bad token is rejected), `200` (a valid one passes) and `200` (no token at all still passes). That third line is the classic surprise: RequestAuthentication alone never *requires* a token. If the second line is also `401`, istiod probably couldn't download the JWKS. Check its log:
   ```bash
   kubectl -n istio-system logs deploy/istiod | grep -i jwks
   ```

5. **Require a token for `/api/*`.** Add a second rule to `productpage-l7.yaml` (under `rules:`, after the first one):
   ```yaml
       - from:
           - source:
               principals: ["cluster.local/ns/default/sa/curl"]   # the workload must be curl...
               requestPrincipals: ["testing@secure.istio.io/testing@secure.istio.io"]   # ...AND carry this user's valid token
         to:
           - operation:
               methods: ["GET"]
               paths: ["/api/*"]
   ```
   Fields inside one `source` must *all* match; separate rules are alternatives. Apply and test:
   ```bash
   kubectl apply -f apps/bookinfo/policies/productpage-l7.yaml
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://productpage:9080/api/v1/products
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer $TOKEN" http://productpage:9080/api/v1/products
   ```
   You should see `403` without the token and `200` with it. One honest limit: `/api/v1/products` through the *ingress gateway* is not affected, because the gateway skips the waypoint. To cover it you'd label the Service `istio.io/ingress-use-waypoint=true`; note that in `notes/week-17.md` rather than doing it now.

6. **Commit all the policies:**
   ```bash
   git add . && git commit -m "feat: default deny with explicit allows and JWT on productpage"
   ```

:::details Reference solution: details-l7.yaml and reviews-l7.yaml (write yours first)
```yaml apps/bookinfo/policies/details-l7.yaml
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: details-waypoint
  namespace: default
spec:
  targetRefs:
    - kind: Service
      group: ""
      name: details
  action: ALLOW
  rules:
    - from:
        - source:
            principals: ["cluster.local/ns/default/sa/bookinfo-productpage"]
```
`reviews-l7.yaml` is identical with `reviews` in place of `details` (name `reviews-waypoint`, Service `reviews`). Note that `targetRefs` to the `reviews` Service covers traffic to `reviews`; if you also route to `reviews-v1`/`-v2`/`-v3` Services directly (week 18), each of those Services needs its own policy or the namespace waypoint as the target.
:::

**Break/fix.** Delete `allow-waypoint-l4.yaml` from the cluster and reload the page. What do you see, and why?

```bash
kubectl delete -f apps/bookinfo/policies/allow-waypoint-l4.yaml
```

:::details Break/fix answer (try it first)
Details and reviews disappear from the page again, and `curl -> details`/`reviews` turn from `403` to `503`. Without the namespace-wide L4 allow, every pod's ztunnel refuses connections from the waypoint, so the L7 policies never get to decide. (productpage and ratings still work, because their own L4 policies list the waypoint.) Re-apply the file.
:::

### Check yourself
:::details What does a RequestAuthentication alone do to a request with no token?
Nothing: it's let through. RequestAuthentication only rejects *invalid* tokens (401). Requiring a token needs an AuthorizationPolicy with `requestPrincipals`.
:::

:::details With `allow-nothing` in place, why does the waypoint need to appear in your allow policies?
Traffic that passes through the waypoint arrives at the destination's ztunnel from the waypoint's identity. Under default deny, ztunnel refuses that unless an L4 ALLOW names `.../sa/waypoint`.
:::

:::details What's the difference between `principals` and `requestPrincipals`?
`principals` is the calling workload's identity from its mTLS certificate. `requestPrincipals` is the end user's `iss/sub` from a validated JWT, and only a waypoint can check it.
:::

:::details Why didn't `allow-nothing` change productpage or ratings at all?
They already had ALLOW policies. `allow-nothing` matches nothing, so it adds no permission; it only matters for workloads that had no ALLOW policy (and were therefore open to all).
:::

Docs: authz jwt authzl4

## Day 5: Prove denied is denied
Goal: A repeatable proof of every allow and denial, and a clear method for debugging a policy that doesn't behave.

:::note
**Outside reading needed today: none.** Everything you need is on this page.
:::

### Learn (25 min)

#### A policy isn't done until you've seen it say no
It's easy to write a policy, see the app still working, and call it done. But "the app still works" only proves the *allows*. A typo can leave a door wide open and you'd never notice. So for every denial you want, you test it from a client that **would otherwise succeed**. If the result changes when you add the policy, the only possible cause is the policy.

#### The method: expected, actual, layer
Debugging policy is deduction, not guessing:

```text Policy debugging, step by step
1. Expected: write what each call SHOULD return (your intended matrix).
2. Actual:   run the matrix. Find the lines that differ.
3. Layer:    read the symptom with the table from Day 3:
               000 (reset, direct)  → a ztunnel refused it
               503 (via a proxy)    → a ztunnel refused the proxy's onward hop
               403 RBAC             → a waypoint's L7 policy refused it
               200 where you wanted a denial → no policy matched; check it's attached at all
4. Evidence: read that layer's log for the line naming both identities.
5. Cause:    compare the policy text with what the log says arrived.
```

#### Tools for step 4 and 5
- **ztunnel logs** (`kubectl -n istio-system logs -l app=ztunnel`): one line per connection, with `src.identity`, `dst.identity` and, for refusals, an error mentioning policy.
- **Waypoint access log** (`kubectl logs deploy/waypoint`): one line per HTTP request, with status and `rbac_access_denied_matched_policy[...]` for L7 denials. `[none]` means "no ALLOW matched"; a name means "this DENY matched".
- **`istioctl x authz check <pod>`**: lists the authorisation policies an Envoy proxy (a waypoint or a sidecar) has loaded. Use it on the waypoint pod. It doesn't work on ztunnel.
- **`istioctl ztunnel-config`**: shows what ztunnel knows; in current releases a `policy` (or `policies`) view lists the L4 policies it holds. Run `istioctl ztunnel-config --help` to see what yours has.
- **`istioctl analyze`**: finds configuration mistakes such as references to things that don't exist. It cannot know that a principal is *misspelled*: `bookinfo-reveiws` is a perfectly valid name for a ServiceAccount that happens not to exist.

#### Words you just met
| Word | Plain meaning |
|---|---|
| Test matrix | Every client-to-target call you care about, with expected and actual results |
| Mismatch | A line where actual differs from expected: the only lines worth investigating |
| `istioctl x authz check` | Lists the authorisation policies an Envoy proxy has loaded |

### Do
1. **Make the matrix check itself.** Change `drills/istio/matrix.sh` so each line has an expected code, prints it next to the actual one, and marks mismatches. Try it yourself first. A worked version follows step 5. Then run it: with all of Day 4's policies in place, every line should say `ok`.

2. **For each denial, find the line in the right log.** Run the matrix, then:
   ```bash
   kubectl -n istio-system logs -l app=ztunnel --since=2m --prefix | grep -i -E 'deny|denied|policy' | tail -5
   kubectl logs deploy/waypoint --since=2m | grep -E '" (403|503) ' | tail -5
   ```
   The `outside` denial won't appear in either as a policy denial; it was a STRICT mTLS refusal (Day 1). The `403`s appear in the waypoint log with `rbac_access_denied_matched_policy[none]`. Match each matrix denial to its log line in `notes/week-17.md`.

3. **Look at what each component holds:**
   ```bash
   istioctl ztunnel-config --help | grep -i polic
   istioctl ztunnel-config policy 2>/dev/null | head -20
   WP=$(kubectl get pod -l gateway.networking.k8s.io/gateway-name=waypoint -o jsonpath='{.items[0].metadata.name}')
   istioctl x authz check $WP
   istioctl analyze -n default
   ```
   You should see ztunnel's L4 policies listed by name (`default/productpage-ztunnel`, `default/allow-from-waypoint`, ...), and from `authz check` a table of the waypoint's loaded policies: action, name and rule count, something like `ALLOW  productpage-waypoint.default  2`. Commands and output formats move between releases: if one isn't there in yours, `--help` shows what is. `istioctl analyze` should say `✔ No validation issues found` right now.

4. **Break it three ways, one at a time.** For each: make the change, run the matrix and Jason's page, find the cause using only the symptom table and logs, then undo it by restoring the file from git and re-applying (or re-apply your saved copy):
   ```bash
   git checkout apps/bookinfo/policies/
   kubectl apply -f apps/bookinfo/policies/
   ```
   Fault b is a new object that isn't in your policy files, so re-applying doesn't remove it. Undo that one by name:
   ```bash
   kubectl delete authorizationpolicy details-deny-default
   ```

   a. **A typo in a principal.** In `ratings-l7.yaml`, change `bookinfo-reviews` to `bookinfo-reveiws` and apply.

   b. **A DENY that's too broad.** Apply a DENY policy on `details` for the whole `default` namespace:
      ```yaml
      apiVersion: security.istio.io/v1
      kind: AuthorizationPolicy
      metadata:
        name: details-deny-default
        namespace: default
      spec:
        selector:
          matchLabels: {app: details}
        action: DENY
        rules:
          - from:
              - source:
                  namespaces: ["default"]
      ```

   c. **A policy aimed at nothing.** In `productpage-l7.yaml`, change the `targetRefs` name to `product-page` (a Service that doesn't exist) and apply. Also look for a `status:` section on the policy:
      ```bash
      kubectl get authorizationpolicy productpage-waypoint -o yaml
      ```

   Answers are in the Break/fix box below; try each one first.

5. **Write each as a scenario** in `drills/istio/breakfix/` (one short markdown file each: the change, the symptom, the cause, the fix), and commit:
   ```bash
   mkdir -p drills/istio/breakfix
   git add drills apps && git commit -m "drill: authorisation break/fix scenarios"
   ```

:::details Worked answer: matrix.sh with expected results
```bash drills/istio/matrix.sh
#!/bin/bash
# Usage: drills/istio/matrix.sh     Columns: what, expected, actual, verdict.
GWIP=$(kubectl get svc bookinfo-gateway-istio -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
IN="kubectl exec deploy/curl -- curl -s -o /dev/null -w %{http_code} -m 5"
OUT="kubectl -n outside exec deploy/curl -- curl -s -o /dev/null -w %{http_code} -m 5"
fail=0
t() {   # t "label" expected command...
  local label=$1 want=$2; shift 2
  local got; got=$("$@" 2>/dev/null); got=${got:-000}
  local mark=ok; [ "$got" = "$want" ] || { mark="MISMATCH"; fail=1; }
  printf '%-30s want %s  got %s  %s\n' "$label" "$want" "$got" "$mark"
}
t "gateway -> productpage"      200 curl -s -o /dev/null -w '%{http_code}' -m 5 http://$GWIP/productpage
t "curl -> productpage"         200 $IN http://productpage:9080/productpage
t "curl -> productpage DELETE"  403 $IN -X DELETE http://productpage:9080/productpage
t "curl -> details"             403 $IN http://details:9080/details/0
t "curl -> reviews"             403 $IN http://reviews:9080/reviews/0
t "curl -> ratings"             403 $IN http://ratings:9080/ratings/1
t "outside -> productpage"      000 $OUT http://productpage.default:9080/productpage
exit $fail
```
Two changes from Day 2: the command is passed as separate words instead of a string for `eval`, which is easier to read, and the script exits non-zero if anything mismatched, so you could run it from CI later.
:::

**Break/fix.** Steps 4a to 4c above: three deliberate faults, found from the matrix and logs alone.

:::details Break/fix answer (try it first)
**a. Typo.** The matrix lines all still pass (none of them is `reviews → ratings`), which is the lesson: your matrix must cover the arrows the app uses. Jason's page shows "Ratings service is currently unavailable". The waypoint log shows a `403` for `ratings` with `rbac_access_denied_matched_policy[none]`: the waypoint refused it at L7, because no ALLOW rule matched the real principal `.../bookinfo-reviews`. `istioctl analyze` says nothing: the misspelled name is valid, it just matches nobody. Add a `reviews -> ratings` check to your matrix (for example `kubectl exec deploy/reviews-v2 -- curl ...` if the image has curl, or the Jason page check).

**b. Broad DENY.** The page shows "Error fetching product details", but `curl -> details` stays `403`: the waypoint refuses `curl` at L7 before it ever makes the onward hop, so the matrix misses this one too. productpage's call passes the waypoint, and then the waypoint's own hop to `details` is refused: the waypoint *is* in namespace `default`, so the DENY matched it, and DENY beats every ALLOW. The waypoint log shows a `503` for `details`, and the ztunnel log names the policy rejection.

**c. Policy aimed at nothing.** The policy no longer attaches to productpage. Depending on your release, `curl -> productpage DELETE` becomes allowed (no L7 rule left, so the app answers, probably `405`), or everything through the waypoint to productpage gets `403` (if the waypoint applies `allow-nothing`). Either way it's a mismatch. `istioctl analyze` may report the missing Service, and newer releases write a status condition on the policy saying it isn't bound to a waypoint. If neither shows anything, `istioctl x authz check` on the waypoint no longer lists `productpage-waypoint`.
:::

### Check yourself
:::details Which log do you check for a reset, and which for a 403?
A reset (`000`) or a 503-through-a-proxy: the ztunnel logs. A 403: the waypoint's access log.
:::

:::details How did `istioctl analyze` help with the missing Service, and did it help with the principal typo?
It can flag a reference to a Service that doesn't exist. It can't catch a misspelled principal, because any string is a valid ServiceAccount name; only testing the arrow shows it.
:::

:::details Why test denials from a client that would otherwise succeed?
So that the policy is the only thing that changed. If a client would have failed anyway (wrong port, not in the mesh), a "denied" result proves nothing about the policy.
:::

:::details Why did the broad DENY on `details` break the page even though productpage is allowed?
Traffic to `details` arrives from the waypoint, whose namespace is `default`. The DENY matched it, and DENY always wins over ALLOW.
:::

Docs: authz analyze ambdebug

## Day 6 (weekend): Policies from git, and a review
Goal: Rebuild the whole security setup from the repo, review the week, and merge. Allow about 2.5 hours.

:::note
**Outside reading needed today: none.** Everything you need is on this page and in your repo.
:::

### Learn (15 min)

#### Why rebuild the policies?
The phase 5 gate asks for "mTLS and an authorisation policy" on a multi-service app, "all from manifests in git". Today's rebuild is the security half of that. It also catches a quiet danger of security work: a policy you fixed by hand in the cluster during debugging, but never saved. That policy vanishes on the next rebuild, and with it a door you thought was locked.

#### Where each file lives
- **App policies** sit next to the app they protect: `apps/bookinfo/policies/`, with a `kustomization.yaml` listing them, referenced from the Bookinfo overlay. Someone reading the app folder sees its security rules.
- **Mesh-wide policies** sit with the cluster: `clusters/lab-kubeadm/istio/peerauthentication-strict.yaml`. It's about the whole mesh, not one app.

#### The week in one table
Use this to check your self-test in step 3.

| Object | Kind | Enforced by | What it says |
|---|---|---|---|
| `default` (istio-system) | PeerAuthentication | ztunnel | STRICT: no plain text into enrolled workloads |
| `allow-nothing` | AuthorizationPolicy | ztunnel (and possibly waypoint) | default deny for every workload in `default` |
| `allow-from-waypoint` | AuthorizationPolicy, no selector | ztunnel | every workload accepts the waypoint's hop |
| `productpage-ztunnel` | AuthorizationPolicy, selector | ztunnel | gateway and waypoint may connect to productpage |
| `ratings-from-reviews` | AuthorizationPolicy, selector | ztunnel | reviews and waypoint may connect to ratings |
| `productpage-waypoint` | AuthorizationPolicy, targetRefs | waypoint | curl: GET on two paths; `/api/*` only with a valid JWT |
| `details-waypoint`, `reviews-waypoint` | AuthorizationPolicy, targetRefs | waypoint | only productpage |
| `ratings-waypoint` | AuthorizationPolicy, targetRefs | waypoint | only reviews |
| `productpage-jwt` | RequestAuthentication | waypoint | trust the test issuer; reject bad tokens |

### Do
1. **Make the policies one Kustomize unit.** Create `apps/bookinfo/policies/kustomization.yaml` listing every policy file, and add `../../policies` to the overlay:
   ```yaml apps/bookinfo/policies/kustomization.yaml
   apiVersion: kustomize.config.k8s.io/v1beta1
   kind: Kustomization
   namespace: default
   resources:
     - productpage-l4.yaml
     - ratings-l4.yaml
     - allow-waypoint-l4.yaml
     - productpage-l7.yaml
     - details-l7.yaml
     - reviews-l7.yaml
     - ratings-l7.yaml
     - productpage-jwt.yaml
     - allow-nothing.yaml
   ```
   ```yaml apps/bookinfo/overlays/lab-kubeadm/kustomization.yaml
   apiVersion: kustomize.config.k8s.io/v1beta1
   kind: Kustomization
   resources:
     - ../../base
     - ../../policies
   ```
   Check it builds:
   ```bash
   kubectl kustomize apps/bookinfo/overlays/lab-kubeadm | grep -c 'kind: AuthorizationPolicy'
   ```
   It should print `8`. If kustomize complains that a file is missing, the list and the folder disagree; compare the list with the folder:
   ```bash
   ls apps/bookinfo/policies
   ```

2. **Delete every policy, then rebuild from git only:**
   ```bash
   drills/istio/matrix.sh > /tmp/matrix-before.txt
   kubectl delete authorizationpolicy,requestauthentication --all -n default
   kubectl delete peerauthentication --all -n istio-system
   drills/istio/matrix.sh                 # many MISMATCH lines: everything is open again
   kubectl apply -f clusters/lab-kubeadm/istio/peerauthentication-strict.yaml
   kubectl apply -k apps/bookinfo/overlays/lab-kubeadm
   sleep 10; drills/istio/matrix.sh > /tmp/matrix-after.txt
   diff /tmp/matrix-before.txt /tmp/matrix-after.txt && echo "identical"
   ```
   With nothing in place, the matrix shows mostly `200`s where you want denials, including `outside -> productpage` (PERMISSIVE is back): a good reminder of what the policies buy you. After the rebuild, `diff` should print nothing and then `identical`. Also log in as Jason once: black stars.

3. **Self-test, no notes.** For each AuthorizationPolicy in the repo, write down whether ztunnel or the waypoint enforces it and which principal(s) it names. Then compare with the table in Learn.

4. **Write `notes/week-17.md`** (the two layers, the waypoint-identity trap, the three kinds of "no", your matrix), then commit, push, open a pull request and merge:
   ```bash
   git add . && git commit -m "feat: bookinfo security policies from git" && git push -u origin phase-05/week-17-security
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

**Break/fix.** Rebuild from git, then compare the matrix with the earlier one; investigate every difference.

:::details Break/fix answer (try it first)
A difference means the cluster had something git doesn't: usually a policy you created or edited by hand while debugging and never saved, or a file missing from the kustomization's `resources:` list. Compare what the cluster holds with your file list:
```bash
kubectl get authorizationpolicy -n default -o name
```
Commit the missing piece and rebuild again. If the matrix shows a short burst of failures right after applying and then settles, that's the few seconds it takes istiod to push the new configuration; wait and re-run before chasing it.
:::

### Check yourself
:::details After the rebuild, did the matrix match without any manual step?
Your own answer. If not, the manual step belongs in git or in the README's rebuild section.
:::

:::details Which policies would break if you removed the waypoint, and how?
Every `targetRefs` policy (`productpage-waypoint`, `details-waypoint`, `reviews-waypoint`, `ratings-waypoint`) and the RequestAuthentication would have nothing to enforce them: method, path and JWT rules would silently stop applying. The L4 policies would keep working, and the waypoint entries in them would simply be unused.
:::

:::details Where would you put a policy that should apply to every namespace?
In the root namespace, `istio-system`, like the STRICT PeerAuthentication. An AuthorizationPolicy there with no selector applies mesh-wide.
:::

Docs: authz isec mtls

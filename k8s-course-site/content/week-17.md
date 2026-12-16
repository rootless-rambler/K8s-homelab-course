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
Security policies are where Istio's two layers matter most. A policy enforced by ztunnel can only see identities and ports; a policy enforced by a waypoint can see HTTP. Writing a policy for the wrong layer is the most common ambient mistake, so you'll do it on purpose once.

### Test clients this week
- `curl` in namespace `default` (enrolled, ServiceAccount `curl`).
- `curl` in namespace `outside` (not enrolled).
- The ingress gateway, ServiceAccount `bookinfo-gateway-istio`.

## Day 1: Verify mutual TLS, then require it
Goal: Show that mesh traffic is mutual TLS with real identities, and make plaintext from outside the mesh impossible.

### Learn (20 min)
- Every enrolled workload gets an X.509 certificate from istiod's CA with a SPIFFE ID in its SAN: `spiffe://<trust domain>/ns/<namespace>/sa/<serviceaccount>`. Certificates are short-lived and rotate automatically.
- Between two ambient workloads, mTLS always happens. What PeerAuthentication controls is what an enrolled workload accepts from clients that aren't in the mesh: `PERMISSIVE` (the default) accepts plaintext too, `STRICT` rejects it.
- A PeerAuthentication in `istio-system` applies mesh-wide; one in a namespace applies there; one with a `selector` applies to matching workloads. In ambient mode, port-level mTLS settings aren't supported.
- Policy objects use `security.istio.io/v1`.
- **How to learn this:**
  - **Anchor:** mTLS between ambient pods is automatic; PeerAuthentication only decides what an enrolled workload accepts from clients outside the mesh.
  - **Inspect or break:** `istioctl ztunnel-config certificates` for identities, ztunnel logs for source and destination SPIFFE IDs, and a plaintext call from `outside`.
  - **Recall:** Say what `PERMISSIVE` and `STRICT` each accept, and how a STRICT rejection looks different from a 403.
  - **Log and link:** Log any wrong assumption about who is affected in `notes/mistakes.md`. Day 2 adds authorisation on top of identity.
- **Tutorial (optional):** [Use Layer 4 security policy](https://istio.io/latest/docs/ambient/usage/l4-policy/). Go to: Peer authentication. Why: explains how a strict PeerAuthentication policy is enforced by ztunnel in ambient mode. About 10 min.

### Do
1. Start the branch and set up the clients:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-05/week-17-security
   mkdir -p apps/bookinfo/policies
   kubectl config use-context lab-kubeadm
   kubectl get pods -n default -l app=curl; kubectl get pods -n outside
   ```
2. Look at the identities ztunnel holds and the certificate details:
   ```bash
   istioctl ztunnel-config certificates | head -20
   istioctl ztunnel-config workloads -o json | jq -r '.[] | select(.namespace=="default") | "\(.name) \(.serviceAccount) \(.protocol)"' | head
   ```
3. Generate traffic from the enrolled client and find both identities in the ztunnel log:
   ```bash
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://ratings:9080/ratings/1
   kubectl -n istio-system logs ds/ztunnel --since=1m | grep ratings | tail -2
   ```
4. Call the same service from `outside`: it works, in plaintext. Then require mTLS mesh-wide:
   ```bash
   kubectl -n outside exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' -m 5 http://ratings.default:9080/ratings/1
   kubectl apply -f - <<'EOF'
   apiVersion: security.istio.io/v1
   kind: PeerAuthentication
   metadata:
     name: default
     namespace: istio-system
   spec:
     mtls:
       mode: STRICT
   EOF
   kubectl -n outside exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' -m 5 http://ratings.default:9080/ratings/1
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://ratings:9080/ratings/1
   ```
   The outside client now fails at connection level (exit code 56 or similar, no HTTP status) and the enrolled one still gets 200.
5. Check the gateway still works: `curl -s -o /dev/null -w '%{http_code}\n' http://$GWIP/productpage` (set `GWIP` as in week 16). The ingress gateway is part of the mesh, so it's unaffected.
6. Save the PeerAuthentication to `clusters/lab-kubeadm/istio/peerauthentication-strict.yaml` and commit: `git add . && git commit -m "feat: mesh-wide strict mtls"`.

**Break/fix.** From the `outside` namespace, call productpage before and after STRICT is applied. Compare the failure with an HTTP 403.

:::details Break/fix answer (try it first)
Under PERMISSIVE the call succeeds in plaintext. Under STRICT ztunnel resets the connection, so `curl` reports a connection reset or empty reply and there is no HTTP status at all. A 403 would mean a policy denied an authenticated request; a reset means the connection never got that far.
:::

### Check yourself
- In ambient mode, is traffic between two enrolled pods encrypted under `PERMISSIVE`?
- What does `STRICT` change, and for whom?
- How does the outside client's failure look different from an HTTP 403?

Docs: mtls isec pa

## Day 2: L4 authorisation with workload identity
Goal: Allow only the ingress gateway to reach `productpage`, enforced by ztunnel, and prove everything else is denied.

### Learn (25 min)
- An AuthorizationPolicy has an `action` (`ALLOW`, `DENY`, `AUDIT`, `CUSTOM`), a target (a `selector` on workload labels, or `targetRefs`), and `rules` with `from` (sources), `to` (operations) and `when` (conditions).
- Evaluation: if any DENY policy matches, the request is denied. Otherwise, if there are no ALLOW policies for the workload, it's allowed. Otherwise it's allowed only if an ALLOW policy matches.
- A policy with a `selector` is enforced by ztunnel. ztunnel can only use L4 attributes: source principals and namespaces, IP blocks, destination ports. If an L4-enforced policy uses an HTTP attribute (methods, paths), ztunnel can't evaluate it and the rule fails safe: for ALLOW policies, the rule never matches.
- A ztunnel denial resets the connection; there's no HTTP response to read.
- So you can see pure L4 first, take the namespace off its waypoint for today. You'll put it back tomorrow.
- **How to learn this:**
  - **Anchor:** ztunnel enforces L4 policy by principal (ServiceAccount identity), ports and IPs only; it never sees HTTP.
  - **Inspect or break:** ztunnel logs for denied connections, `kubectl get authorizationpolicy -A`, and a call from a pod with the wrong ServiceAccount.
  - **Recall:** State which fields an L4 policy may use and what happens if you add an HTTP path to it.
  - **Log and link:** Log any policy that silently stopped working in `notes/mistakes.md`. Day 3 adds the L7 rules.
- **Tutorial (optional):** [Enforce authorization policies](https://istio.io/latest/docs/ambient/getting-started/enforce-auth-policies/). Go to: Enforce Layer 4 authorization policy. Why: gives the project's own identity-based allow policy on Bookinfo, to compare with yours. About 15 min.

### Do
1. Take `default` off the waypoint for now (the waypoint itself stays):
   ```bash
   kubectl label ns default istio.io/use-waypoint-
   ```
2. Write `productpage-l4.yaml`: an ALLOW policy selecting `app: productpage` that only admits the principal `cluster.local/ns/default/sa/bookinfo-gateway-istio`. Apply it.
3. Build a small test matrix script, so you prove allows and denials the same way every time:
   ```bash drills/istio/matrix.sh
   #!/bin/bash
   # prints the HTTP code (or 000 for a reset) for each client and target
   GWIP=$(kubectl get svc bookinfo-gateway-istio -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
   t() { printf '%-28s %s\n' "$1" "$(eval "$2" 2>/dev/null || echo 000)"; }
   t "gateway -> productpage"  "curl -s -o /dev/null -w '%{http_code}' -m 5 http://$GWIP/productpage"
   t "curl -> productpage"     "kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}' -m 5 http://productpage:9080/productpage"
   t "curl -> ratings"         "kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}' -m 5 http://ratings:9080/ratings/1"
   t "curl -> ratings DELETE"  "kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}' -m 5 -X DELETE http://ratings:9080/ratings/1"
   t "outside -> productpage"  "kubectl -n outside exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}' -m 5 http://productpage.default:9080/productpage"
   ```
4. Run it: only the gateway gets 200 for `productpage`. The in-mesh `curl` gets a reset (000). `ratings` is untouched because no policy selects it.
5. Add a DENY policy for `ratings` that rejects anything from namespace `outside`, and a second ALLOW policy on `ratings` for `bookinfo-reviews` only. Run the matrix and explain every line.
6. Break it on purpose: add `to: [{operation: {methods: ["GET"]}}]` to the L4 `productpage` policy. Run the matrix: the gateway is now denied too, because ztunnel can't see methods and the ALLOW rule can't match. Check `istioctl analyze` for a warning, then remove the `to` block.
7. Commit the policies and the matrix: `git add . && git commit -m "feat: L4 authorisation policies and test matrix"`.

:::details Stuck? Reference solution (write yours first)
```yaml apps/bookinfo/policies/productpage-l4.yaml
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
```
```yaml apps/bookinfo/policies/ratings-l4.yaml
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: ratings-deny-outside
  namespace: default
spec:
  selector:
    matchLabels: {app: ratings}
  action: DENY
  rules:
    - from:
        - source:
            namespaces: ["outside"]
---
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
:::

### Check yourself
- With one ALLOW policy on a workload, what happens to requests that match no rule?
- Why does a methods rule in a selector-based policy lock everyone out?
- Why does a ztunnel denial show as a reset rather than a 403?

Docs: authz authzl4 ambsec

## Day 3: L7 authorisation with a waypoint
Goal: Enforce method and path rules on `productpage` through the waypoint, and keep the L4 policy consistent with the new hop.

### Learn (25 min)
- An AuthorizationPolicy with `targetRefs` pointing at a Service (or at the waypoint Gateway) is enforced by the waypoint, which sees HTTP. Rules can then use `methods`, `paths`, `hosts`, `headers` and request principals.
- Once a waypoint is in the path, the destination's ztunnel sees the waypoint as the source, not the original client. Any L4 ALLOW policy on the destination must also allow the waypoint's identity (`cluster.local/ns/default/sa/waypoint`), and the original-client checks move to the L7 policy.
- An L7 denial returns HTTP 403 with the body `RBAC: access denied`, which is easy to tell apart from an L4 reset.
- Ingress gateways don't route through waypoints by default. Traffic from the gateway to `productpage` goes straight to ztunnel unless the Service is labelled `istio.io/ingress-use-waypoint=true`.
- **How to learn this:**
  - **Anchor:** L7 rules (methods, paths, headers) are enforced at the waypoint, so the policy must attach to the waypoint or Service with `targetRefs`.
  - **Inspect or break:** `istioctl waypoint list`, waypoint logs showing `RBAC: access denied`, and `istioctl analyze` for a mistargeted policy.
  - **Recall:** Explain why the L4 policy must also allow the waypoint's identity.
  - **Log and link:** Log the hop you forgot to allow in `notes/mistakes.md`. Day 4 puts everything behind default deny.
- **Tutorial (optional):** [Use Layer 4 security policy](https://istio.io/latest/docs/ambient/usage/l4-policy/). Go to: Choosing enforcement points when waypoints are introduced. Why: explains why the waypoint's identity changes where an L4 policy should attach. About 10 min.

### Do
1. Put the namespace back on its waypoint:
   ```bash
   kubectl label ns default istio.io/use-waypoint=waypoint
   istioctl waypoint list -n default
   ```
2. Update the L4 policy on `productpage` to also allow the waypoint's identity, apply it, and run the matrix. `curl -> productpage` now passes L4 (via the waypoint) and is allowed.
3. Write `productpage-l7.yaml`: an ALLOW policy with `targetRefs` to the `productpage` Service that admits only `GET` from principal `cluster.local/ns/default/sa/curl`. Apply it and test:
   ```bash
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' http://productpage:9080/productpage          # 200
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' -X DELETE http://productpage:9080/productpage  # 403
   kubectl exec deploy/curl -- curl -s -X DELETE http://productpage:9080/productpage                                    # RBAC: access denied
   ```
4. Restrict by path too: allow `GET` on `/productpage` and `/static/*` only, then show that `GET /api/v1/products` from `curl` is denied with 403.
5. Read the decision in the waypoint's log: `kubectl logs deploy/waypoint --tail=20 | grep -i rbac`.
6. Break it on purpose: delete the waypoint identity from the L4 policy. Every request from `curl` through the waypoint is now reset, and the L7 policy never gets a say. Note in `notes/week-17.md` how you'd recognise this from symptoms alone (000 instead of 403), then fix it.
7. Commit: `git add . && git commit -m "feat: L7 authorisation through the waypoint"`.

:::details Stuck? Reference solution (write yours first)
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
```yaml apps/bookinfo/policies/productpage-l7.yaml
apiVersion: security.istio.io/v1
kind: AuthorizationPolicy
metadata:
  name: productpage-waypoint
  namespace: default
spec:
  targetRefs:
    - kind: Service
      group: ""
      name: productpage
  action: ALLOW
  rules:
    - from:
        - source:
            principals:
              - cluster.local/ns/default/sa/curl
      to:
        - operation:
            methods: ["GET"]
            paths: ["/productpage", "/static/*"]
```
:::

### Check yourself
- Which component enforces a policy with `targetRefs` to a Service, and which enforces one with a `selector`?
- Why must the L4 policy allow the waypoint's identity?
- How do you tell an L7 denial from an L4 denial by the response alone?

Docs: authz wp ambsec

## Day 4: Default deny and end-user authentication
Goal: Lock the namespace down to an explicit allow list, and require a valid JWT for one path.

### Learn (20 min)
- An "allow nothing" policy (an ALLOW policy with an empty `spec`, or with no rules) in a namespace means nothing is allowed until other ALLOW policies open specific paths. It's the mesh version of a default-deny NetworkPolicy.
- `RequestAuthentication` tells a waypoint which JWT issuers to trust and where to fetch their keys (JWKS). It rejects requests with invalid tokens but lets requests with no token through. Requiring a token takes an AuthorizationPolicy with `requestPrincipals: ["*"]` or a specific `issuer/subject`.
- Istio's repo has sample JWKS and tokens for exactly this exercise; use the URLs from the Istio JWT task for your release.
- Policies stack. Write down the intended matrix first, then add policies until the matrix matches.
- **How to learn this:**
  - **Anchor:** Allow-nothing first, then one ALLOW per arrow in your intended matrix; RequestAuthentication alone never rejects a missing token.
  - **Inspect or break:** Your `matrix.sh` before and after each policy, and `istioctl analyze -n default`.
  - **Recall:** Without notes, say what `requestPrincipals` means and why a bad token and a missing token behave differently.
  - **Log and link:** Log each arrow you forgot in `notes/mistakes.md`. Day 5 turns the matrix into a proof.
- **Tutorial (optional):** [Authentication Policy](https://istio.io/latest/docs/tasks/security/authentication/authn-policy/). Go to: End-user authentication, then Require a valid token. Why: walks through RequestAuthentication with a real JWT, though its examples use sidecars, so attach your policy to the waypoint instead. About 20 min.

### Do
1. Write the matrix you want in `notes/week-17.md`: gateway to productpage allowed; productpage to details and reviews allowed; reviews to ratings allowed; everything else denied.
2. Apply an allow-nothing policy to `default` (L4, so it applies to every workload in the namespace) and watch the matrix go red:
   ```bash
   kubectl apply -f - <<'EOF'
   apiVersion: security.istio.io/v1
   kind: AuthorizationPolicy
   metadata:
     name: allow-nothing
     namespace: default
   spec: {}
   EOF
   drills/istio/matrix.sh
   ```
3. Add ALLOW policies, one per arrow in your intended matrix, by principal, including the waypoint wherever traffic passes through it. Check the product page in a browser via the gateway after each one, and keep going until it renders fully with ratings.
4. Add JWT authentication on the waypoint for `productpage`. Take the JWKS URL and demo token from the Istio "JWT authentication" task for your release:
   ```bash
   kubectl apply -f - <<'EOF'
   apiVersion: security.istio.io/v1
   kind: RequestAuthentication
   metadata:
     name: productpage-jwt
     namespace: default
   spec:
     targetRefs:
       - kind: Service
         group: ""
         name: productpage
     jwtRules:
       - issuer: "testing@secure.istio.io"
         jwksUri: "https://raw.githubusercontent.com/istio/istio/release-1.32/security/tools/jwt/samples/jwks.json"
   EOF
   TOKEN=$(curl -s https://raw.githubusercontent.com/istio/istio/release-1.32/security/tools/jwt/samples/demo.jwt)
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' -H "Authorisation: Bearer bad" http://productpage:9080/productpage
   kubectl exec deploy/curl -- curl -s -o /dev/null -w '%{http_code}\n' -H "Authorisation: Bearer $TOKEN" http://productpage:9080/productpage
   ```
   An invalid token gets 401; a valid one passes; no token still passes until you require one.
5. Require a token for `/api/*` paths on `productpage` with an ALLOW rule using `requestPrincipals: ["testing@secure.istio.io/testing@secure.istio.io"]`, and test with and without it.
6. Commit all the policies: `git add . && git commit -m "feat: default deny with explicit allows and JWT on productpage"`.

**Break/fix.** Apply allow-nothing before adding any ALLOW policy, and read the response from the product page.

:::details Break/fix answer (try it first)
Everything fails: the gateway cannot reach productpage and every internal hop is denied. Add one ALLOW per arrow. If the page renders but without reviews or ratings, you missed an arrow, or you forgot the waypoint's identity where traffic passes through it.
:::

### Check yourself
- What does a RequestAuthentication alone do to a request with no token?
- With `allow-nothing` in place, why does the waypoint need to appear in your allow policies?
- What's the difference between `principals` and `requestPrincipals`?

Docs: authz jwt authzl4

## Day 5: Prove denied is denied
Goal: A repeatable proof of every allow and denial, and a clear method for debugging a policy that doesn't behave.

### Learn (15 min)
- A security policy isn't done until you've seen it deny. Test each denial from a client that would otherwise succeed, so a failure can only be the policy.
- `istioctl x authz check <pod>` lists the policies that apply to a workload's proxy (for sidecars and waypoints). For ztunnel, `istioctl ztunnel-config` shows the policies and workloads it knows about. `istioctl analyze` catches policies that reference missing things.
- Logs tell you which layer denied: the waypoint log shows `rbac_access_denied` style responses; the ztunnel log shows the connection being denied with the identities involved.
- **How to learn this:**
  - **Anchor:** Debugging policy is deduction: write the expected matrix, run it, then find which layer (ztunnel or waypoint) answered.
  - **Inspect or break:** ztunnel and waypoint logs side by side, and your three deliberate faults.
  - **Recall:** Take a coin-flip fault from a friend or script and name the layer within two minutes.
  - **Log and link:** Log the three symptoms and their causes in `notes/mistakes.md`. Day 6 rebuilds policy from git.
- **Tutorial (optional):** [Troubleshoot issues with waypoints](https://istio.io/latest/docs/ambient/usage/troubleshoot-waypoint/). Go to: Problems with traffic routing or security policy. Why: gives the project's own checklist for a policy that isn't being enforced. About 10 min.

### Do
1. Extend `drills/istio/matrix.sh` so it prints the expected result next to the actual one and marks mismatches, then run it.
2. For each denial in the matrix, find the line in the right log that explains it:
   ```bash
   kubectl -n istio-system logs ds/ztunnel --since=2m | grep -i -E 'deny|denied|rbac' | tail
   kubectl logs deploy/waypoint --since=2m | grep ' 403 ' | tail
   ```
3. Inspect what each component has:
   ```bash
   istioctl ztunnel-config policies 2>/dev/null | head -30 || istioctl ztunnel-config all -o json | jq '.policies | length'
   istioctl x authz check deploy/waypoint
   istioctl analyze -n default
   ```
   Commands and output formats move between releases: if one isn't there in yours, `istioctl ztunnel-config --help` and `istioctl x --help` show what is.
4. Break it on purpose, three ways, one at a time, and use only the matrix and logs to find each: a typo in a principal (`bookinfo-reveiws`), a DENY policy for namespace `default` on `details`, and an L7 policy pointing at a Service name that doesn't exist.
5. Write each as a scenario in `drills/istio/breakfix/` and commit: `git add drills && git commit -m "drill: authorisation break/fix scenarios"`.

**Break/fix.** Steps 4 and 5 above: three deliberate faults, found from the matrix and logs alone.

:::details Break/fix answer (try it first)
A mistyped principal never matches, so calls are denied and the log shows no matching rule. A DENY policy for the namespace on `details` blocks everything, even calls you ALLOW, because DENY wins. A policy targeting a missing Service attaches to nothing, so it has no effect and `istioctl analyze` can flag it.
:::

### Check yourself
- Which log do you check for a reset, and which for a 403?
- How did `istioctl analyze` help with the missing Service, and did it help with the principal typo?
- Why test denials from a client that would otherwise succeed?

Docs: authz analyze ambdebug

## Day 6 (weekend): Policies from git, and a review
Goal: Rebuild the whole security setup from the repo, review the week, and merge. Allow about 2.5 hours.

### Learn (10 min)
- The Istio gate asks for mTLS and an authorisation policy on a multi-service app, all from manifests in git. Today's rebuild is the security half of that.
- Keep policy files next to the app they protect (`apps/bookinfo/policies/`) and mesh-wide ones with the cluster (`clusters/lab-kubeadm/istio/`).
- **How to learn this:**
  - **Anchor:** Policy in git is policy you can rebuild and review; the matrix is the test that proves the rebuild.
  - **Inspect or break:** Delete all policies, re-apply from the repo, then diff the matrix output against the saved one.
  - **Recall:** Recite the five policy objects of the week and what each does.
  - **Log and link:** Log anything that differed after rebuild in `notes/mistakes.md`. Week 18 moves from who may call to how traffic is routed.

### Do
1. Add `apps/bookinfo/policies/kustomization.yaml` and reference it from the Bookinfo overlay, so `kubectl apply -k apps/bookinfo/overlays/lab-kubeadm` brings back the app with every policy.
2. Delete all AuthorizationPolicies, RequestAuthentications and the PeerAuthentication, then rebuild from git only and run the matrix. It should match exactly.
3. Write a quick self-test, no notes: for each of the five ALLOW policies, say whether ztunnel or the waypoint enforces it and which principal it names.
4. Write `notes/week-17.md` (the two layers, the waypoint identity trap, your matrix), commit, push, open a pull request with what you learned, and merge it:
   ```bash
   git add . && git commit -m "feat: bookinfo security policies from git" && git push -u origin phase-05/week-17-security
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

**Break/fix.** Rebuild from git, then compare the matrix with the earlier one; investigate every difference.

:::details Break/fix answer (try it first)
A difference means a policy was applied by hand and never committed, or apply ordering left a window. Commit the missing policy, and apply the allow-nothing policy last.
:::

### Check yourself
- After the rebuild, did the matrix match without any manual step?
- Which policies would break if you removed the waypoint, and how?
- Where would you put a policy that should apply to every namespace?

Docs: authz isec mtls

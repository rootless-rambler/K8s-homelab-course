---
week: 25
phase: 6
title: VM networking
short: Networking
cluster: lab-k3s
branch: phase-06/week-25-vm-networking
summary: Reach a VM through the default pod network, expose its SSH and web ports with Services, and put a web app running in a VM behind an Ingress. Optionally add a secondary network with Multus and a bridge. Apply a NetworkPolicy to a VM.
lede: You treat rocky1 like any other workload on the network. You look at how masquerade connects the guest to the pod network, give it Services with stable names, publish a web app from inside the VM through Traefik, optionally attach it to the libvirt network with Multus, and lock it down with NetworkPolicy.
links: kvnet kvsvc kvnp multus
---
Everything this week uses rocky1 in namespace `vms`, with its persistent root and data disks from week 24. Because a VM runs in a launcher pod, Services, Ingress and NetworkPolicy select it by the labels in the VM's `spec.template.metadata.labels`, which KubeVirt copies to the pod.

### What you'll have by Sunday
- Services `rocky1-ssh` and `rocky1-web` in `vms`, and an Ingress for `rocky1.lab.test` through Traefik.
- A web server inside rocky1 installed by cloud-init, so it comes back after a rebuild.
- NetworkPolicies in `apps/vms/netpol/` that allow only the traffic you intend.

## Day 1: The pod network and masquerade
Goal: Understand how a masquerade interface connects the guest to the cluster, and test traffic in and out of the VM.

### Learn (25 min)
- With `masquerade` binding, the guest gets a private address on a small internal network inside the launcher pod (by default 10.0.2.2, with 10.0.2.1 as the gateway) from a DHCP server KubeVirt runs there. The pod NATs traffic between the guest and the pod's real IP.
- To the rest of the cluster, the VM's address is the pod IP. Pods and other VMs reach it there, and its outbound traffic leaves with the pod IP, so cluster DNS, Services and NetworkPolicy all treat it as a pod.
- The interface's optional `ports` list limits which ports are forwarded into the guest. With no list, all ports are forwarded.
- Masquerade is the default for the pod network and supports live migration. `bridge` binding on the pod network gives the guest the pod IP directly but doesn't support live migration.
- **How to learn this:**
  - **Anchor:** Masquerade NAT gives the guest a private address behind the launcher pod's IP.
  - **Inspect or break:** `ip a` in the guest and `kubectl get vmi -o wide`.
  - **Recall:** Say which ports are forwarded by default.
  - **Log and link:** Log reachability issues in `notes/mistakes.md`. Day 2 adds Services.
- **Tutorial (optional):** [Interfaces and Networks - KubeVirt user guide](https://kubevirt.io/user-guide/network/interfaces_and_networks/). Go to: masquerade. Why: documents the masquerade binding and its limits, to check your reading of the traffic path. About 10 min.

### Do
1. Start the branch and compare the addresses the guest and the cluster see:
   ```bash
   cd ~/k8s-lab && git switch main && git pull && git switch -c phase-06/week-25-vm-networking
   kubectl -n vms get vmi rocky1 -o jsonpath='{.status.interfaces}{"\n"}' | jq
   kubectl -n vms get pod -l vm.kubevirt.io/name=rocky1 -o wide
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'ip -4 a show eth0; ip route; cat /etc/resolv.conf'
   ```
2. From inside the guest, reach the cluster and the internet:
   ```bash
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'getent hosts kubernetes.default.svc.cluster.local; curl -sk https://kubernetes.default.svc/healthz; echo; curl -sI https://dl.rockylinux.org | head -1'
   ```
3. From a normal pod, reach the VM by its pod IP:
   ```bash
   VMIP=$(kubectl -n vms get vmi rocky1 -o jsonpath='{.status.interfaces[0].ipAddress}')
   kubectl -n vms run nettest --rm -it --restart=Never --image=busybox -- nc -zv -w 3 $VMIP 22
   ```
4. Look at the NAT rules inside the launcher pod's network namespace from the host (read-only):
   ```bash
   PID=$(pgrep -f 'guest=vms_rocky1' | head -1)
   sudo nsenter -t $PID -n ip -4 a
   sudo nsenter -t $PID -n nft list ruleset | head -40
   ```
5. Break it on purpose: add `ports: [{name: ssh, port: 22}]` to the masquerade interface, restart the VM, and test port 22 and another port you open in the guest (`python3 -m http.server 8000`). Only 22 is forwarded. Remove the list.
6. Write in `notes/week-25.md` the path of a packet from a pod to the guest's SSH daemon, and commit.

**Break/fix.** Step 5 above: forward only port 22, then test another port.

:::details Break/fix answer (try it first)
Only the listed ports are forwarded to the guest. Remove the `ports` list to forward all.
:::

### Check yourself
- What IP does the guest have on eth0 with masquerade, and what IP does the cluster see?
- What does the `ports` list on a masquerade interface do?
- Why does NetworkPolicy work on a VM without anything KubeVirt-specific?

Docs: kvnet kvaccess

## Day 2: Services for SSH and web
Goal: Give rocky1 stable names with Services, reach it by name from a normal pod, and compare ClusterIP, NodePort and `virtctl expose`.

### Learn (20 min)
- A Service selects the launcher pod by labels from the VM template, so put a stable label such as `app: rocky1` there. Labels added to the VM object's own metadata don't reach the pod.
- The Service's name gives the VM a DNS name: `rocky1-ssh.vms.svc.cluster.local`. That's what the gate means by "reachable by name".
- `virtctl expose vm` writes a Service for you from the VM's labels. It's quick for experiments; for git, write the YAML.
- NodePort and LoadBalancer Services work the same as for pods. On lab-k3s, ServiceLB handles LoadBalancer.
- **How to learn this:**
  - **Anchor:** A Service selects the launcher pod through VM labels.
  - **Inspect or break:** `kubectl get svc,endpoints` and `virtctl expose`.
  - **Recall:** Compare ClusterIP, NodePort and `virtctl expose`.
  - **Log and link:** Log empty-endpoint cases in `notes/mistakes.md`. Day 3 adds Ingress.
- **Tutorial (optional):** [Service objects - KubeVirt user guide](https://kubevirt.io/user-guide/network/service_objects/). Go to: Expose VirtualMachineInstance as a ClusterIP Service. Why: shows the project's virtctl expose examples for each Service type. About 10 min.

### Do
1. Check the label on the launcher pod: `kubectl -n vms get pod -l vm.kubevirt.io/name=rocky1 --show-labels`.
2. Write `apps/vms/rocky1/svc.yaml` with two Services: `rocky1-ssh` (ClusterIP, port 22) and `rocky1-web` (ClusterIP, port 80), both selecting `app: rocky1`. Apply and check endpoints:
   ```bash
   kubectl apply -f apps/vms/rocky1/svc.yaml
   kubectl -n vms get svc,endpointslices
   ```
3. From a normal pod, SSH to the VM by name with a throwaway key copied in (or just check the port with `nc`):
   ```bash
   kubectl -n vms run sshclient --rm -it --restart=Never --image=alpine -- sh -c \
     'apk add -q openssh-client && nc -zv rocky1-ssh 22 && ssh -o StrictHostKeyChecking=no -o BatchMode=yes lab@rocky1-ssh true; echo exit=$?'
   ```
   `exit=255` with "Permission denied (publickey)" proves you reached the SSH daemon by name.
4. Try `virtctl expose` with a NodePort and connect from your desktop:
   ```bash
   virtctl -n vms expose vm rocky1 --name rocky1-np --type NodePort --port 22
   kubectl -n vms get svc rocky1-np
   ssh -p <nodeport> lab@<lab-k3s host IP>
   ```
   Open the port in firewalld on the host if needed, and delete the Service and the firewall rule afterwards.
5. Break it on purpose: change the Service selector to `app: rocky-1`. Check `kubectl -n vms get endpointslices`, see the empty endpoints, and note the symptom from the client (timeout or refused). Fix it.
6. Commit: `git add . && git commit -m "feat: rocky1 services"`.

:::details Stuck? Reference solution (write yours first)
```yaml apps/vms/rocky1/svc.yaml
apiVersion: v1
kind: Service
metadata:
  name: rocky1-ssh
  namespace: vms
spec:
  selector:
    app: rocky1
  ports:
    - name: ssh
      port: 22
      targetPort: 22
---
apiVersion: v1
kind: Service
metadata:
  name: rocky1-web
  namespace: vms
spec:
  selector:
    app: rocky1
  ports:
    - name: http
      port: 80
      targetPort: 80
```
:::

### Check yourself
- Where must the label a Service selects be set on a VirtualMachine?
- What DNS name does a pod in another namespace use for rocky1's SSH Service?
- What did the client see when the Service had no endpoints?

Docs: kvsvc svc dns

## Day 3: A web app in the VM behind an Ingress
Goal: Install a web server inside rocky1 with cloud-init, and publish it through Traefik with an Ingress.

### Learn (20 min)
- Anything you install in a VM by hand is lost when you rebuild it from the image. Put it in cloud-init (`packages`, `write_files`, `runcmd`) so the VM's manifest describes the whole server. Cloud-init only runs first-boot modules once per instance, so changes to user data need a fresh instance to take effect.
- An Ingress for a VM is the same as for a pod: Traefik sends traffic to the Service's endpoints, which are the launcher pod's IP, and masquerade forwards it into the guest.
- If the guest runs its own firewall, it must allow the port too. That's a layer pods don't have.
- **How to learn this:**
  - **Anchor:** Ingress sends HTTP to a Service that points at the VM.
  - **Inspect or break:** `kubectl describe ingress` and `curl -H 'Host: ...'`.
  - **Recall:** Trace the request path from client to guest.
  - **Log and link:** Log 502s in `notes/mistakes.md`. Day 4 is optional Multus.

### Do
1. Add a web server to rocky1's cloud-config in `vm.yaml`: install `nginx`, write a page that shows the hostname, and enable the service. Then rebuild the guest so cloud-init runs again: change the instance ID or delete and recreate the root disk from the image (your data disk is separate, so it survives).
   ```yaml Added to the cloud-config
   packages:
     - qemu-guest-agent
     - nginx
   write_files:
     - path: /usr/share/nginx/html/index.html
       content: |
         <h1>Hello from the rocky1 VM</h1>
   runcmd:
     - [systemctl, enable, --now, qemu-guest-agent]
     - [systemctl, enable, --now, nginx]
   ```
2. Check from inside and from a pod:
   ```bash
   virtctl -n vms ssh lab@vm/rocky1 -i ~/.ssh/id_ed25519 -c 'systemctl is-active nginx; curl -s localhost | head -3; sudo firewall-cmd --state 2>/dev/null || echo no-firewalld'
   kubectl -n vms run webtest --rm -it --restart=Never --image=busybox -- wget -qO- http://rocky1-web
   ```
3. Write `apps/vms/rocky1/ingress.yaml`: an Ingress with class `traefik` for host `rocky1.lab.test` to `rocky1-web:80`. Apply it, add `rocky1.lab.test` to `/etc/hosts` on your desktop pointing at the lab-k3s host, and browse to it.
   ```bash
   kubectl apply -f apps/vms/rocky1/ingress.yaml
   curl -s -H 'Host: rocky1.lab.test' http://<lab-k3s host IP>/
   ```
4. Add HTTPS: terminate TLS at Traefik with a self-signed certificate in a Secret (as in week 5) and add a `tls` section. Keep the key out of git for now.
5. Break it on purpose: inside the guest, run `sudo systemctl stop nginx`. Find the symptom at each layer: Traefik's answer (502 or 504), the Service's endpoints (still there, because the pod is fine), and the guest. Note that readiness probes on VMs exist for exactly this (`readinessProbe` in the VMI spec); add an HTTP readiness probe on port 80 and repeat.
6. Commit: `git add . && git commit -m "feat: nginx in rocky1 behind traefik ingress"`.

:::details Stuck? Reference solution (write yours first)
```yaml apps/vms/rocky1/ingress.yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: rocky1
  namespace: vms
spec:
  ingressClassName: traefik
  rules:
    - host: rocky1.lab.test
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: rocky1-web
                port:
                  number: 80
```
```yaml Readiness probe in the VM template spec
      readinessProbe:
        httpGet:
          port: 80
        initialDelaySeconds: 60
        periodSeconds: 10
```
:::

### Check yourself
- Why install nginx with cloud-init rather than by hand?
- With nginx stopped, why did the Service keep its endpoint until you added a readiness probe?
- What extra firewall layer can a VM have that a pod doesn't?

Docs: ing kvsvc kvprobes

## Day 4: Optional: a second network with Multus and a bridge
Goal: Attach rocky1 to the libvirt network on the host as a second interface, using Multus and the bridge CNI plugin, so lab machines can reach it directly.

### Learn (25 min)
- Multus is a CNI "meta-plugin": the cluster's normal CNI (Flannel on K3s) still gives every pod its first interface, and Multus adds more interfaces described by `NetworkAttachmentDefinition` objects (NADs).
- K3s keeps CNI files in its own paths. The K3s docs give a HelmChart for Multus with those paths set; use the version they show, or a newer one, and keep the two charts at the same version.
- The `bridge` CNI plugin, which K3s ships, connects an interface to a Linux bridge on the node. Connecting to `virbr0`, the libvirt network bridge on your host, puts the VM on 192.168.122.0/24 beside lab-kubeadm's VMs. With no IPAM in the NAD, the guest asks libvirt's DHCP server for an address itself.
- On the VM side, the interface uses `bridge` binding and the network refers to the NAD with `multus.networkName`. This is optional: skip to Day 5 if you're short of time, and don't build the gate on it.
- **How to learn this:**
  - **Anchor:** Multus gives a second NIC through a NetworkAttachmentDefinition.
  - **Inspect or break:** `kubectl get net-attach-def` and launcher pod events.
  - **Recall:** Say what the NAD contains.
  - **Log and link:** Log CNI errors in `notes/mistakes.md`. Day 5 locks down.
- **Tutorial (optional):** [Interfaces and Networks - KubeVirt user guide](https://kubevirt.io/user-guide/network/interfaces_and_networks/). Go to: multus. Why: shows how a Multus network and a bridge interface are declared on a VM. About 10 min.

### Do
1. Deploy Multus with the HelmChart from the K3s docs (host-local variant, which needs no extra IPAM daemon), saved as `clusters/lab-k3s/multus/multus.yaml`:
   ```bash
   kubectl apply -f clusters/lab-k3s/multus/multus.yaml
   kubectl -n kube-system get pods | grep -i multus
   kubectl get crd network-attachment-definitions.k8s.cni.cncf.io
   ```
2. Check the bridge exists and note its name and subnet: `ip -4 a show virbr0` and `sudo virsh net-dumpxml default | grep -E 'bridge|range'`.
3. Write the NAD in `vms`:
   ```yaml apps/vms/rocky1/nad-libvirt.yaml
   apiVersion: k8s.cni.cncf.io/v1
   kind: NetworkAttachmentDefinition
   metadata:
     name: libvirt-br
     namespace: vms
   spec:
     config: |
       {
         "cniVersion": "0.3.1",
         "name": "libvirt-br",
         "type": "bridge",
         "bridge": "virbr0",
         "ipam": {}
       }
   ```
4. Add a second interface `lan` with `bridge: {}` and a network `lan` with `multus: {networkName: libvirt-br}` to rocky1, restart it, and check the guest got a 192.168.122.x address on its second NIC (`ip -4 a`; run `sudo nmcli device connect eth1` if NetworkManager didn't bring it up). Then from the host and from a lab-kubeadm VM, if it's running, `ping` that address.
5. Break it on purpose: point the NAD at a bridge name that doesn't exist (`virbr9`), restart the VM, and read the launcher pod's events for the CNI error. Put it back. If the second NIC gets no DHCP address at all on your host, write down what you tried; firewall and libvirt rules on your host decide this, and it's fine to remove the second interface and move on.
6. Commit what worked: `git add . && git commit -m "feat: optional multus bridge to libvirt network"`.

**Break/fix.** Step 5 above: a NAD pointing at a missing bridge.

:::details Break/fix answer (try it first)
The launcher pod fails to start with a CNI error naming the missing bridge. Restore the bridge name.
:::

### Check yourself
- What does Multus add, and what does it leave to the cluster's main CNI?
- Why can the guest get a 192.168.122.x address with no IPAM in the NAD?
- Which binding does the secondary interface use, and what does that mean for live migration?

Docs: multus k3smultus kvnet

## Day 5: NetworkPolicy on a VM
Goal: Lock rocky1 down with NetworkPolicy: default deny, then allow SSH from an admin pod, HTTP from Traefik, and DNS out.

### Learn (20 min)
- KubeVirt's docs say VMIs and pods are treated the same by NetworkPolicy, because the VM's labels are on its launcher pod. K3s enforces NetworkPolicy with its embedded controller.
- NetworkPolicy applies to the pod network interface only. Traffic on a Multus bridge interface bypasses it, so a secondary network needs its own controls.
- Allowing Traefik means allowing traffic from its pods in `kube-system`: combine a `namespaceSelector` and a `podSelector` in the same `from` entry.
- **How to learn this:**
  - **Anchor:** NetworkPolicy applies to the launcher pod, so default-deny blocks the VM too.
  - **Inspect or break:** `kubectl describe netpol` and connection tests from an admin pod.
  - **Recall:** List the three allows the VM needs.
  - **Log and link:** Log lockouts in `notes/mistakes.md`. Day 6 rebuilds.
- **Tutorial (optional):** [NetworkPolicy - KubeVirt user guide](https://kubevirt.io/user-guide/network/networkpolicy/). Go to: Create NetworkPolicy to Deny All Traffic. Why: gives the project's own default-deny and allow examples for VM pods. About 10 min.

### Do
1. Write `apps/vms/netpol/` with four policies for namespace `vms`: `default-deny` (ingress and egress for all pods), `allow-dns` (egress to kube-dns on 53 UDP and TCP), `rocky1-ssh` (ingress on 22 to `app: rocky1` only from pods labelled `role: admin` in `vms`), and `rocky1-web` (ingress on 80 to `app: rocky1` from the Traefik pods in `kube-system`).
2. Apply them and test each path:
   ```bash
   kubectl apply -f apps/vms/netpol/
   kubectl -n vms run admin --rm -it --restart=Never --labels=role=admin --image=busybox -- nc -zv -w 3 rocky1-ssh 22
   kubectl -n vms run other --rm -it --restart=Never --image=busybox -- nc -zv -w 3 rocky1-ssh 22
   curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: rocky1.lab.test' http://<lab-k3s host IP>/
   ```
   Expected: admin connects, other times out, the Ingress answers 200.
3. Test the VM's outbound traffic: from inside the guest, `curl -sI https://dl.rockylinux.org` now fails (egress denied), while `getent hosts kubernetes.default.svc.cluster.local` works. Add an egress rule if you want the VM to reach the internet for updates, and decide whether it belongs in git.
4. Note that `virtctl ssh` and `virtctl console` still work: they go through the API server and the node, not the pod network's ingress path. Write down why that matters for a locked-down VM.
5. Break it on purpose: remove the `namespaceSelector` from the Traefik rule so it only has `podSelector: app.kubernetes.io/name=traefik`. The Ingress times out, because that selector now looks for Traefik pods in `vms`. Put it back.
6. Commit: `git add . && git commit -m "feat: networkpolicy for vms namespace"`.

:::details Stuck? Reference solution (write yours first)
```yaml apps/vms/netpol/policies.yaml
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny
  namespace: vms
spec:
  podSelector: {}
  policyTypes: [Ingress, Egress]
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: allow-dns
  namespace: vms
spec:
  podSelector: {}
  policyTypes: [Egress]
  egress:
    - to:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: kube-system
          podSelector:
            matchLabels:
              k8s-app: kube-dns
      ports:
        - {protocol: UDP, port: 53}
        - {protocol: TCP, port: 53}
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: rocky1-ssh
  namespace: vms
spec:
  podSelector:
    matchLabels:
      app: rocky1
  policyTypes: [Ingress]
  ingress:
    - from:
        - podSelector:
            matchLabels:
              role: admin
      ports:
        - {protocol: TCP, port: 22}
---
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: rocky1-web
  namespace: vms
spec:
  podSelector:
    matchLabels:
      app: rocky1
  policyTypes: [Ingress]
  ingress:
    - from:
        - namespaceSelector:
            matchLabels:
              kubernetes.io/metadata.name: kube-system
          podSelector:
            matchLabels:
              app.kubernetes.io/name: traefik
      ports:
        - {protocol: TCP, port: 80}
```
:::

### Check yourself
- Why does a NetworkPolicy `podSelector` match a VM?
- Which traffic does NetworkPolicy not see, and why?
- Why did removing the `namespaceSelector` break the Ingress?

Docs: kvnp np npdecl

## Day 6 (weekend): Networking from git, and a gate rehearsal
Goal: Rebuild rocky1 with its Services, Ingress and policies from git, and rehearse the "reachable by name from a normal pod" part of the gate. Allow about 3 hours.

### Learn (10 min)
- Gate: "A VM with an imported root disk and a data disk, reachable by name through a Service from a normal pod, defined entirely in git manifests, and recoverable after you delete and recreate it." You now have every piece; this weekend checks they fit together.
- A rebuild test only counts if you start from the repo, not from what's already in the cluster.
- **How to learn this:**
  - **Anchor:** Services, Ingress and policies belong in git next to the VM.
  - **Inspect or break:** Rebuild and run name-based reachability tests.
  - **Recall:** List every object in the networking set.
  - **Log and link:** Log gaps in `notes/mistakes.md`. Week 26 covers migration.

### Do
1. Make `apps/vms/rocky1/kustomization.yaml` list the DataVolumes, VM, Services and Ingress, and `apps/vms/kustomization.yaml` include `rocky1/` and `netpol/` (and the NAD if you kept it).
2. Delete the VM, Services, Ingress and policies (`kubectl delete -k apps/vms` keeps nothing, so first check the DataVolumes are standalone and decide whether to keep them by deleting the other objects by name).
3. Apply `kubectl apply -k apps/vms`, wait for the VM, and from a normal pod with `role: admin` check `rocky1-ssh` and `rocky1-web` by name, and the Ingress from your desktop. Check `/data` kept its files.
4. Write the rebuild steps and timings in `notes/week-25.md` and a draft gate procedure in `notes/phase-06.md`.
5. Commit, push, open a pull request and merge:
   ```bash
   git add . && git commit -m "notes: week 25 vm networking" && git push -u origin phase-06/week-25-vm-networking
   gh pr create --fill --base main && gh pr merge --merge
   git switch main && git pull
   ```

**Break/fix.** Rebuild and test reachability by name; then remove the Service and see how the failure presents.

:::details Break/fix answer (try it first)
Name lookups return NXDOMAIN and the Ingress returns 503 when there are no endpoints. A missing Service is a naming failure, not a VM failure.
:::

### Check yourself
- From a fresh apply, how long until rocky1 answers on its Service name?
- Which object would you delete to make rocky1 unreachable from pods but still reachable with `virtctl ssh`?
- Is there anything in the running cluster that isn't in `apps/vms`?

Docs: kvsvc kvnp kust

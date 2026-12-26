# Kubernetes course: CKA, Istio and KubeVirt

Dec 14, 2026

## Overview

This course takes you from your first K3s deployments to the CKA exam, then on to Istio and KubeVirt, in eight phases over about 34 weeks. Everything you do is committed to one git repo.

The order is deliberate. The CKA comes first because it gives you the skills the other two build on (networking, storage, RBAC, troubleshooting) and a concrete exam to aim at. Istio comes next because it extends Kubernetes networking and security. KubeVirt follows because it leans on storage, networking and operators, which you'll have practised by then. A GitOps capstone ties the lot together.

The pacing assumes 8 to 10 hours a week, for example five evenings of 1.5 hours plus a longer weekend session. Week numbers are estimates: compress the phases you find easy and repeat the ones you don't.

Every phase has the same shape: what to learn, labs to build, drills to repeat, and a gate. Don't move on until you can pass the gate without notes. The CKA is the main certification target. The Istio Certified Associate (ICA) is an optional extra at the end of the Istio phase.

## At a glance

*Diagram: Eight phases, with the CKA exam as the first big gate (roadmap · 8 phases, 8 gates)*

Each phase ends at a gate, and the CKA exam in phase 4 is the first major one. Istio, KubeVirt and the GitOps capstone build on it.

## Lab layout

Two clusters run on the Rocky Linux server for most of the course, and a third, disposable one joins them in phase 8. The K3s install from week 1 stays as a fast playground, and a kubeadm cluster in KVM virtual machines gives you the exam-style environment.

| Cluster | Where it runs | Used for | Phases |
| --- | --- | --- | --- |
| lab-k3s | K3s directly on the Rocky host | Quick experiments, git and GitOps practice, KubeVirt | 1, 6, 7 |
| lab-kubeadm | KVM/libvirt VMs: 1 control plane (2 vCPU, 4GB) and 2 workers (4 vCPU, 16GB each), later 3 control planes | CKA practice, Istio | 3 to 5, 7 |
| lab-iac | KVM/libvirt VMs built by Terraform and Terragrunt: 1 server and 1 agent (2 vCPU, 4GB each), running K3s | Infrastructure as code; destroyed and rebuilt from code | 8 |

The CKA is built around kubeadm-style clusters: etcd backups, cluster upgrades and node repairs. K3s uses SQLite by default instead of etcd and upgrades differently, so exam practice goes in the VMs, not on K3s.

KubeVirt needs hardware virtualisation on the node. The [KubeVirt install guide](https://kubevirt.io/user-guide/operations/installation) suggests checking with `virt-host-validate qemu`. Running it on lab-k3s uses the host's `/dev/kvm` directly. Live-migration labs need more than one node, so for those enable nested virtualisation on the host and run KubeVirt on lab-kubeadm as well.

Keep the VM definitions (cloud-init files and an Ansible playbook or shell script) in the repo under `infra/`, so you can destroy and rebuild the VMs whenever you like. The course site has a homelab baseline page with the sizing, the CIDR and address plan, the NFS export and the nested virtualisation check.

## Git workflow

One private repo called `k8s-lab` holds everything from day one, and `main` must always be rebuildable. Your commit history becomes the record of what you learned.

**Repo layout**

```
k8s-lab/
  README.md
  notes/        one markdown file per week: what you learned, mistakes, key commands
  phase-01-foundations/ ... phase-07-gitops/   labs and exercises, one folder per phase
  clusters/     per-cluster config for lab-k3s, lab-kubeadm and lab-iac
  apps/         manifests per app, with Kustomize base and overlays
  infra/        cloud-init, Ansible or scripts that build the VMs
  iac/          Terraform modules and Terragrunt units (phase 8)
  drills/       tasks and break/fix scenarios, in drills/<domain>/
    solutions/  your solutions, in drills/solutions/<domain>/
```

**Branches and tags**

- Make one short-lived branch per week, such as `phase-02/week-05-networking`, and merge it into `main` through a pull request to yourself. Write what you learned in the description.
- Tag the commit at the end of each phase gate: `phase-02-complete`, then `cka-passed` after the exam.
- Never leave `main` in a state you couldn't rebuild a cluster from.

**Commits**

- Commit at the end of every session, even if it's small.
- Use a short prefix so history is searchable: `feat:` for something new, `fix:` for a repair, `drill:` for exam practice, `notes:` for write-ups.
- Commit your failures too. Keep a running `notes/mistakes.md` of what broke and why.

**Keep secrets out**

- Add `kubeconfig` files, keys, and any real Secret manifest to `.gitignore` before your first commit.
- Add a pre-commit secret scanner such as gitleaks.
- Real secrets come back into git in phase 7, encrypted with SOPS or Sealed Secrets.

**Git skills to practise alongside**

- `git revert` versus `git reset`: you'll use revert as your rollback in GitOps.
- `git bisect` to find which commit broke a deployment.
- `git rebase -i` to tidy a branch before merging.
- `git stash` and `git worktree` for switching tasks without losing work.

The habit that matters most is that every cluster change goes into git before or immediately after you make it. By phase 7 the repo is the source of truth and the cluster just follows it.

## Phase 1: Foundations (weeks 1 to 2)

Goal: get comfortable with the basic objects and the tools around them, and put your work under version control from the start.

**Week 1: K3s basics.** Follow the separate K3s week 1 lesson plan: install K3s, then work through pods, Deployments, Services, Ingress, config, probes, storage and a small app with a database.

**Week 2: tools and habits**

- Create the `k8s-lab` repo using the layout above, and commit the week 1 manifests.
- Practise the git basics: branch, merge, tag, `revert` and `bisect`.
- Get fast with `kubectl`: aliases, completion, `--dry-run=client -o yaml` to generate manifests, and `kubectl explain` to read field docs.
- Learn a terminal editor well enough to edit YAML quickly (the exam gives you a terminal, not an IDE).
- Learn Helm and Kustomize at a basic level. Install one chart with Helm, then restructure one of your apps into a Kustomize base and an overlay. Both are in the current CKA scope.

**Gate: rebuild from git.** Uninstall K3s, reinstall it, and redeploy your week 1 project from the repo with `kubectl apply -k`, with no manual fixes.

## Phase 2: CKA core (weeks 3 to 7)

Goal: master workloads, scheduling, networking and storage until you can do them from memory, at speed. These domains are worth 45% of the exam.

The CKA has five weighted domains, and troubleshooting is the largest. This phase covers three of them, phase 3 covers the other two, and troubleshooting is practised in every phase.

| Exam domain | Weight | Covered in |
| --- | --- | --- |
| Troubleshooting | 30% | Every phase, mainly 3 and 4 |
| Cluster Architecture, Installation & Configuration | 25% | Phase 3 |
| Services & Networking | 20% | Phase 2, week 5 |
| Workloads & Scheduling | 15% | Phase 2, weeks 3 and 4 |
| Storage | 10% | Phase 2, week 6 |

The exam was updated in February 2025 to add Helm, Kustomize, operators, extension interfaces (CNI, CSI, CRI) and Gateway API, and the five weights stayed the same. Check the current curriculum PDF in the CNCF curriculum repo before you start, because quarterly updates follow Kubernetes releases.

**Week 3: workloads.** Deployments, rolling updates and rollbacks, ConfigMaps and Secrets, resource requests and limits, the Horizontal Pod Autoscaler, Jobs and CronJobs, Helm and Kustomize.

**Week 4: scheduling.** `nodeSelector`, node and pod affinity, taints and tolerations, DaemonSets, static pods, and how requests and limits affect placement. Use `kubectl describe` to read scheduling failures.

**Week 5: services and networking.** Service types, CoreDNS, Ingress and the Gateway API, and NetworkPolicy (K3s enforces NetworkPolicy out of the box). Write a policy that blocks everything and then opens one path, and test it with a throwaway pod.

**Week 6: storage.** PersistentVolumes and Claims, StorageClasses, access modes, reclaim policies, volume expansion, and mounting volumes into pods.

**Week 7: mixed drills.** Write 20 or so small tasks across all five areas, each phrased like an exam question, and time yourself on each. Put them in `drills/` with your solutions.

**Every week**

- Do the labs on lab-k3s and commit the manifests.
- Practise with only the kubernetes.io docs open, since that is what the exam allows.
- Add one break/fix scenario to `drills/` and fix it a week later without notes.

**Gate: timed tasks, no notes.** Complete a mixed set of tasks from these domains using only `kubectl` and the official docs, and finish each one inside the time you gave it.

## Phase 3: CKA cluster administration (weeks 8 to 12)

Goal: build, back up, upgrade and repair a kubeadm cluster. This covers the 25% cluster architecture domain and most of the 30% troubleshooting domain.

All work in this phase happens on lab-kubeadm, in KVM VMs defined in `infra/`.

**Week 8: build a cluster by hand.** Create the VMs, install containerd, run `kubeadm init`, install a CNI plugin, and join two workers. Then explore what you built: the certificates in `/etc/kubernetes/pki`, the static pod manifests for the control plane, and the kubelet configuration.

**Week 9: etcd and high availability.** Take an etcd snapshot with `etcdctl` and restore it into a working cluster. Then rebuild the control plane as three nodes behind a load balancer (for example HAProxy) and kill one to watch the cluster keep working.

**Week 10: upgrades and node maintenance.** Upgrade the cluster one minor version with `kubeadm upgrade`, control plane first, then workers. Practise `cordon`, `drain` and `uncordon`, and learn the version skew rules between components.

**Week 11: access control and extension points.** RBAC with Roles, ClusterRoles, bindings and ServiceAccounts. Create a new user with a certificate signing request and a kubeconfig. Install a CRD and an operator, and learn where CNI, CSI and CRI plug into the cluster.

**Week 12: troubleshooting.** Write break/fix scenarios for yourself, or ask a friend to break the cluster, and fix them using `journalctl -u kubelet`, `crictl`, `kubectl describe` and the control plane logs. Cover at least these:

- A node stuck `NotReady`
- A stopped kubelet or container runtime
- A typo in a static pod manifest
- Broken cluster DNS
- A Service with the wrong selector
- A NetworkPolicy that blocks too much
- A pod that cannot be scheduled

**Gate: rebuild with no notes.** Build a fresh cluster from the VMs, upgrade it one minor version, take and restore an etcd backup, and fix three scenarios you haven't seen before. Commit the scripts and your notes, and tag `phase-03-complete`.

## Phase 4: CKA exam preparation (weeks 13 to 15)

Goal: turn what you know into speed and accuracy under exam conditions, then sit the exam.

The exam is online and proctored, entirely hands-on at a command line, and gives you 2 hours. It costs $445 including one free retake. Quarterly updates follow Kubernetes releases, so check the Linux Foundation FAQ for the Kubernetes version the exam environment uses and make sure your practice cluster matches it. Third-party guides report 15 to 20 tasks and a 66% passing score, and describe killer.sh simulator sessions bundled with the exam purchase. Confirm all of that in the candidate handbook when you book.

**Week 13: speed.** Set up the exam shell habits: aliases, completion, an exported `$do` variable for `--dry-run=client -o yaml`, and your editor settings. Practise finding things quickly in the kubernetes.io docs search. Redo your weakest drills from phases 2 and 3.

**Week 14: simulation.** Work through your own `drills/` bank again, then take your first killer.sh session under exam conditions: one sitting, no notes, docs only. Spend a full day reviewing every task you missed or ran slowly on, and write the lessons into `notes/`.

**Week 15: final review and exam.** Take the second killer.sh session, fix remaining weak spots, then book and sit the exam.

**Exam habits**

- The exam uses several clusters. Run the `kubectl config use-context` command given at the top of each task before you do anything else.
- Do the quick, certain tasks first and flag the long ones for later.
- Troubleshooting is 30%, so don't leave it until the last minutes.
- Verify each result before moving on, for example by checking pods are `Running`, not just that your command succeeded.

**Gate: sit the CKA.** When you pass, tag the repo `cka-passed` and add a short write-up of what the exam covered to `notes/`.

## Phase 5: Istio service mesh (weeks 16 to 21)

Goal: secure, route and observe traffic between services without changing application code, in both of Istio's data plane modes.

A service mesh moves cross-cutting network concerns (encryption, identity, retries, routing, telemetry) out of your apps and into infrastructure. Istio's control plane is `istiod`. Its data plane has two modes. In sidecar mode, an Envoy proxy runs beside every pod. In ambient mode, a per-node component called `ztunnel` handles encrypted L4 traffic and optional waypoint proxies handle L7 features, so pods don't need sidecars or restarts. Ambient is where the project is investing: the Istio 1.31 release is current, and at KubeCon North America 2026 the project announced ambient multi-network as generally available along with support for migrating from sidecars to ambient. Learn ambient first, then sidecar mode for comparison, because you'll meet both in real clusters.

Run this phase on lab-kubeadm, which uses standard CNI paths. K3s keeps its CNI files in non-standard locations, so follow the K3s notes in the Istio docs if you try it there.

**Week 16: install and first traffic.** Install Istio in ambient mode with `istioctl` and again with Helm. Install the Gateway API CRDs, deploy the Bookinfo sample app, enrol a namespace in the mesh, and send traffic through an ingress gateway.

**Week 17: security.** Verify mTLS between services. Write `PeerAuthentication` and `AuthorizationPolicy` resources, first at L4 using workload identity, then at L7 with a waypoint proxy. Prove a denied request is denied.

**Week 18: traffic management.** Weighted routing for a canary release, header-based routing, retries and timeouts, circuit breaking and fault injection. Do each with both Istio's own routing resources and Gateway API `HTTPRoute`s, and note where they differ.

**Week 19: sidecar mode and migration.** Repeat the week 16 to 18 labs with sidecar injection enabled. Then move a workload from sidecar to ambient and note what changes.

**Week 20: observability and diagnostics.** Metrics with Prometheus and Grafana, the Kiali service graph, and distributed tracing. Learn the `istioctl` diagnostic commands (`analyze`, `proxy-status` and the ambient config commands) and use them to find problems.

**Week 21: break/fix and upgrades.** Write mesh break/fix scenarios (a conflicting policy, a wrong host, an unlabelled namespace) and fix them. Upgrade Istio with a canary control plane revision.

**Optional: ICA exam.** The Istio Certified Associate is a 120-minute exam of 15 to 20 hands-on tasks, with a 68% pass mark and a $250 fee according to current guides. Traffic management and security carry most of the weight. Check the exam page for the Istio version it uses, because an older announcement referred to 1.26, and decide whether to sit it after this phase.

**Gate: secure mesh app.** Deploy a multi-service app in the mesh with mTLS and an authorization policy, canary a new version with weighted routing, and find and fix a broken mesh configuration using `istioctl`, all from manifests in git.

## Phase 6: KubeVirt (weeks 22 to 26)

Goal: run and manage virtual machines as Kubernetes objects, using the same storage, networking and tooling as your containers.

KubeVirt adds VM types to the Kubernetes API. A `VirtualMachine` describes the desired VM, a `VirtualMachineInstance` is the running one, and each instance runs inside a `virt-launcher` pod that hosts QEMU/KVM. Supporting components handle scheduling and per-node control, and the Containerized Data Importer (CDI) loads disk images into PVCs. You manage VMs with `kubectl` and a helper CLI called `virtctl`.

The latest release is KubeVirt v1.9.0 (22 July 2026), built for Kubernetes v1.36 and supported on the two versions before it. Check your cluster's Kubernetes version against the KubeVirt support matrix before installing. K3s is a certified Kubernetes distribution, so the standard install should apply, but if something differs, the KubeVirt docs and community notes are the place to look.

**Week 22: prerequisites and install.** Run `virt-host-validate qemu` on the host. Install the KubeVirt operator and create the KubeVirt custom resource, then wait for it to report available. Know what the software emulation fallback is and why you should only use it when hardware virtualisation is missing. Install `virtctl`.

**Week 23: your first VMs.** Write a `VirtualMachine` manifest with a cloud-init user and SSH key. Start, stop and restart it, and connect with `virtctl console`, `virtctl vnc` and `virtctl ssh`. Watch the `virt-launcher` pod and see how the VM relates to it.

**Week 24: storage.** Install CDI, import a Rocky Linux cloud image into a PVC with a DataVolume, boot a VM from it, and add a second data disk. Take a VM snapshot, clone a VM, and note what happens to the disks when you delete a VM.

**Week 25: networking.** Reach a VM through the default pod network, expose its SSH and web ports with Services, and put a web app running in a VM behind an Ingress. Optionally add a secondary network with Multus and a bridge. Apply a NetworkPolicy to a VM.

**Week 26: operations.** Set CPU and memory sizing with instance types, and watch what happens to VMs when you drain a node. For live migration you need more than one node and shared ReadWriteMany storage, so build that on lab-kubeadm with nested virtualisation enabled, for example using NFS or Ceph for the shared storage. Finish by running a VM and a containerised app side by side and connecting them.

**Gate: VM beside a pod.** A VM with an imported root disk and a data disk, reachable by name through a Service from a normal pod, defined entirely in git manifests, and recoverable after you delete and recreate it.

## Phase 7: GitOps capstone (weeks 27 to 30)

Goal: make git the source of truth, so a tool running in each cluster keeps it matching the repo and you can rebuild everything from scratch.

Start with Argo CD, because its UI shows what is happening while you learn, then try Flux for comparison. Both watch a git repo and apply what's in it. The CNCF also has a Certified GitOps Associate exam if you want a credential, but it's optional.

**Week 27: install and first sync.** Install Argo CD on lab-k3s. Define an Application that points at a folder in your repo, sync it, then change the repo and watch the cluster follow. Turn on self-heal and delete something by hand to see it come back. Learn the app-of-apps pattern or ApplicationSets.

**Week 28: move everything under GitOps.** Bring your apps from earlier phases under management, along with your Istio configuration on lab-kubeadm and your KubeVirt VMs on lab-k3s. Use Kustomize overlays so each cluster gets its own settings.

**Week 29: secrets and checks.** Store secrets encrypted in git with SOPS and age, or Sealed Secrets. Add a validation step that checks manifests before they're merged, using `kubectl --dry-run` or a linter such as kubeconform, run from a git pre-commit hook or CI job.

**Week 30: disaster recovery.** Wipe both clusters and rebuild them using only the repo and a short written procedure. Then break production on purpose with a bad commit and roll it back with `git revert`.

**Gate: full rebuild from git.** Both clusters come back from the repo with one documented procedure, and a `git revert` rolls back a bad change. Tag `phase-07-complete` and write up the whole procedure in the README, because that is your portfolio piece.

## Phase 8: Infrastructure as code (weeks 31 to 34)

Goal: describe the VMs, the network and the cluster bootstrap in code, keep the state safely on lab-k3s, and build or destroy a whole cluster with one command.

Phase 7 made git the source of truth for what runs inside the clusters. Phase 8 does the same for the layer underneath. You learn Terraform on things that cannot hurt (files on disk, then a namespace on lab-k3s), add remote state and modules, use Terragrunt to keep environments DRY, and finish with lab-iac, a disposable K3s cluster in KVM VMs. Everything works the same with OpenTofu: replace `terraform` with `tofu`.

**Week 31: Terraform basics.** Providers, resources, variables, the plan and apply loop, and state, first with local files and then with a namespace on lab-k3s.

**Week 32: state and modules.** Inspect and change state safely (`state mv`, `import`, `moved` blocks), keep it in a Kubernetes Secret with a Lease for locking, and write reusable modules.

**Week 33: Terragrunt.** Units, `root.hcl`, `include`, `dependency` and `run --all`, to keep environments DRY.

**Week 34: lab-iac.** Build the libvirt network, the base image and two Rocky Linux 10 VMs running K3s from Terragrunt units, then destroy and rebuild the lot from a clean clone.

**Gate: rebuild lab-iac from a clean clone.** Destroy lab-iac completely, then rebuild it from a fresh clone of the repo with one `terragrunt run --all -- apply`, with every unit's state and lock on lab-k3s. A second plan shows no changes. Tag `phase-08-complete`.

## Sources

The CNCF CKA page was opened in full. The other figures come from search results, so confirm exam details on the official pages before booking.

- [Certified Kubernetes Administrator (CKA), CNCF](https://www.cncf.io/training/certification/cka/): exam length, domains and weights, price, free retake, quarterly updates
- [CKA study guide](https://slauger.github.io/kubestronaut/cka/): domain list and practice resources
- [CKA curriculum overview, KubeDojo](https://kube-dojo.github.io/k8s/cka): task count and passing score (third party)
- [CKA credential directory entry](https://umbrex.com/resources/professional-credentials-directory/cka/): February 2025 competency update
- [CNCF curriculum repository](https://github.com/cncf/curriculum): official curriculum PDFs, including CKA, ICA and CGOA
- [Istio 1.31.0 announcement](https://istio.io/news/releases/1.31.x/announcing-1.31/): current Istio release
- [CNCF: Istio ambient multi-network GA](https://cncf.io/blog/2026/11/10/istio-enables-global-availability-for-all-workloads-traditional-agentic-and-beyond): ambient mode status
- [Istio Certified Associate, CNCF](https://www.cncf.io/training/certification/ica/): ICA price
- [ICA exam overview, KubeDojo](https://kube-dojo.github.io/k8s/ica): format, duration, passing score (third party)
- [KubeVirt installation guide](https://kubevirt.io/user-guide/operations/installation): hardware virtualisation check, operator install
- [KubeVirt release notes](https://kubevirt.io/user-guide/release_notes/): v1.9.0 and supported Kubernetes versions

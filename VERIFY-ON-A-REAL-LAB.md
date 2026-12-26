# Things to verify on a real lab

The week pages were rewritten without access to a lab. Commands and expected
output come from knowledge of how the tools behave, not from a run. This file
collects what the rewriting agents were unsure about, by week. When you run a
week, check its items first. If a page is wrong, fix the page.

Weeks 16, 17, 19, 20, 22 and 25 were finished by agents that hit a usage limit
before sending their report, so they have no list here. Treat every
version-specific name in those weeks (Istio and KubeVirt API versions, chart
versions, event wording) as unverified.

## Cross-cutting

- **NFS volume expansion.** `csi-driver-nfs` may not support growing a claim, and
  `ReadWriteOncePod` on it is uncertain. Weeks 6, 13, 24 and 26 are written to
  cover either outcome.
- **SELinux on `hostPath`.** Writes under `/srv/k8s-pv` probably need
  `chcon -t container_file_t`. Added in week 6; the same applies wherever
  `hostPath` is used.
- **Rocky 10 repos and images.** Whether Docker's and HashiCorp's dnf repos
  support RHEL 10, and the exact Rocky 10 cloud image name (weeks 8, 30).
- **Missing tools on Rocky 10.** `iptables-save`, `nc -z` (busybox), `etcdctl`,
  `etcdutl`, metrics-server. Fallbacks are given in places; check each.
- **Exact output and error wording** everywhere is approximate ("roughly").

## Week 1

- gitleaks `rev: v8.30.1` exists; the first hook run builds it with Go.
- K3s installs cleanly on Rocky Linux 10 with SELinux enforcing.
- Day 7: the Wiki.js (`ghcr.io/requarks/wiki:2`) environment variable names, the
  readiness path `/`, and first-run behaviour.
- `pip install --user pre-commit` works on Rocky 10 (else the venv fallback).

## Weeks 2-4

- `get-helm-3` may now install Helm 4 (week 2).
- Exact event wording for `FailedScheduling`, quota and LimitRange rejections,
  and the `Preempted by` event (weeks 3, 4).
- `kubectl edit` invalid-save behaviour and the `/tmp/kubectl-edit` file.
- `helm create` indentation versus the `env` snippet.
- Kustomize `images:` and patch matching against your week 1 Deployment.
- `OutOfcpu` pod status (week 4 day 1); HPA scale-up and scale-down timings
  (week 3 day 4).

## Weeks 5-7

- Week 5 day 3: nginx plus `seed.sh` replaces agnhost for blue/green.
- Week 5 day 4: the Envoy Gateway version is a placeholder; `ResolvedRefs`
  message wording is approximate.
- Week 5 day 1: `iptables-save` may be absent; an `nft` fallback is given.
- Week 6 day 1: eviction demo timing (disk-backed `emptyDir`).
- Week 6 days 3-4: `virt_use_nfs` boolean; whether `ReadWriteOncePod` works on
  `nfs-csi`.
- K3s ServiceLB `svclb` pod naming and the Traefik pod labels.

## Weeks 8-9

- Whether `containerd config default` (2.x) still has `SystemdCgroup = false`.
- Whether Calico needs `operator-crds.yaml`.
- kubeadm config API still `v1beta4` in v1.36.
- Whether `virbr0` is in firewalld's `libvirt` zone (NFS backups), and whether
  the `virtinterfaced` socket exists on Rocky 10.
- Exact error texts: wrong certificate key, truncated snapshot, quorum loss.

## Weeks 10-12

- Whether kubeadm upgrades CoreDNS and kube-proxy only after the last control
  plane is upgraded.
- The `NotReady` grace period (40 or 50 seconds).
- Exact dnf and `etcdutl` error wording.
- `crictl info` CNI field names on containerd 2.
- Whether the `bitnami/kubectl` image is still available.
- `kubectl config set` base64 behaviour; extended expiry on mounted
  ServiceAccount tokens.

## Weeks 13-15

- Gateway address, port and the `lab-gw` namespace used in drills are guesses.
- The `NotAllowedByListeners` Gateway condition name.
- Kustomize overlay folder name and the week 11 Backup CRD fields are assumed.
- Whether the two killer.sh sessions share tasks.
- Exam domain weights come from the phase page; exam version, pass mark and
  killer.sh details must be taken from the Linux Foundation pages.

## Weeks 18, 21, 23, 24

- Whether an ambient waypoint applies VirtualService fault and retry settings,
  and the default retry policy (2 retries on 503).
- Week 21: the `revision-tags-mwc.yaml` template name, rolling a tag back to the
  revision-less istiod, and whether waypoints restart when the tag moves.
- The Kustomize namespace rename and the gate overlay's `sed` on principals.
- The Bookinfo star-colour HTML that `split-gw.sh` looks for.
- `virsh` inside the `compute` container, and the launcher helper container
  names (for example `guest-console-log`).
- csi-driver-nfs expansion and snapshots, the chart value
  `externalSnapshotter.enabled`, and whether a VM snapshot survives deleting its
  VM.
- KubeVirt and CDI API versions (`v1beta1` written; check
  `kubectl api-resources`).

## Weeks 26-28

- Instance types API `instancetype.kubevirt.io/v1beta1` versus `v1`; which field
  holds the revision; hot-plug versus `RestartRequired`.
- KubeVirt's default eviction strategy and the drain error text.
- Whether `argocd appset generate` exists in the pinned CLI (fallback:
  `appset create --dry-run`).
- Whether Argo CD's built-in health checks cover KubeVirt and CDI objects.
- GitHub token permissions for Flux bootstrap (Administration read/write
  written; Flux docs may say read-only).
- How Kustomize treats a `target` patch that matches nothing.

## Weeks 29-31

- Sealed Secrets chart version and controller log wording.
- Whether the latest `kubernetes` Terraform provider is 3.x or 2.x.
- kubeconform `v0.7.0` is still the right pin.
- Whether the `-skip Secret` workaround works for SOPS files.
- Whether `.gitleaksignore` accepts `#` comments.
- Whether applying the Sealed Secrets key backup fails with a
  `resourceVersion` error.
- Whether KubeVirt's webhook rejects `runStrategy: Allways`.
- Whether GitHub enforces required checks on a private repo on the free plan.

## Weeks 32-34

- libvirt provider v0.9 attribute names: `ips`, `create = { content = { url } }`,
  `backing_store`, the `devices` shape, `running`, the cloud-init disk `path`.
- Terragrunt flags: `--filter` (fallback `--queue-include-dir`),
  `hcl validate --inputs`, `render`, `list --dag --tree`; whether Terragrunt 1.x
  exists.
- CI workflow: `TG_VERSION` is a placeholder (`vX.Y.Z`); action majors
  (`@v4`, `@v4`, `@v6`) are unconfirmed.
- Example chart versions: podinfo 6.17.0, argo-cd 10.20.12, argocd-apps 2.0.10.
- `terraform output NAME` for sensitive values; whether `removed` with
  `destroy = false` is supported in your OpenTofu version.
- Week 34 day 4: K3s "Node password rejected" fix (delete the node, restart the
  agent) after rebuilding an agent's disk.

## Added by the formatting and editorial QA pass

- Week 1 `.gitignore` patterns `*-secret.yaml`, `*.crt` and `*.pem` silently
  ignore TLS and Secret files you meet in week 5; use `git add -f` or adjust.
- Week 4 day 4: the kubelet's static pod path on K3s is stated from memory.
- Week 6 day 3: the SELinux boolean for container NFS writes may be
  `container_use_nfs` rather than `virt_use_nfs` (the latter is for VMs).
- Week 9: the claim that etcd 3.6 removed `etcdctl snapshot restore` and
  `snapshot status` (use `etcdutl`).
- Week 10: `kubectl create pdb --min-available` syntax and upgrade output wording.
- Week 11 day 6: `bitnami/kubectl:latest` may no longer exist (a fallback is
  given). Week 12 day 2: `kubectl --server=https://cp1:6443` assumes the API
  certificate covers the name `cp1`.
- Weeks 17, 20: exact `istioctl` ambient subcommand names, for example
  `ztunnel-config policy` versus `policies`.
- Week 26 day 6: the gate assumes Services named `rocky1-ssh` and `rocky1-web`.
- Week 30 day 4: `<lab-k3s host IP>` is a placeholder to fill in.
- Week 34 and week 31: libvirt provider v0.9 and Helm 3.x schemas, pinned GitHub
  Action versions, Terragrunt `--filter` and `render` flags.
- `git rebase -i` and `git worktree` are mentioned on the git page but not
  practised in any week.

## Added by the content review (December 2026)

A full read-through fixed steps that would break when followed. These points
could not be settled without running them.

- Weeks 1, 5: a Service with no endpoints is said to give Traefik's
  `503 no available server`. That needs `allowEmptyServices`; without it the
  answer is 404. Check what K3s's bundled Traefik does.
- Week 2 day 5: whether `--set replicaCount=abc` fails at install or at rollout
  (the `helm rollback` target depends on it). Day 6: whether Kustomize errors on
  a JSON patch whose target matches nothing.
- Phase 2, week 5: busybox `nc -z` support, and `wget` in the agnhost image.
- Week 6 day 4: shrink-rejection wording with RecoverVolumeExpansionFailure.
- Week 9 day 4: `dnf install kubeadm-1.36.x` to match a lower patch may need
  `dnf downgrade`.
- Week 10 day 4: `kubeadm init phase certs apiserver --config` with only a
  ClusterConfiguration must pick cp3's address (192.168.122.13).
- Week 13 B7, week 21 day 5: whether Kustomize's `namespace:` renames a
  Namespace object from the base.
- Week 14 E6: a second LoadBalancer on host port 8080 never gets an address
  under ServiceLB (the drill now uses 8081).
- Week 17 day 4: whether a waypoint enforces a namespace-wide `allow-nothing`.
  Week 18 day 4: default retry count. Week 19 day 3: `NC` versus `NR` flags.
  Week 19 day 4: whether VirtualService is still Alpha in ambient on 1.32.
- Week 20: the waypoint `reporter` label and Kiali's waypoint display.
- Week 22 day 4: `kubectl auth can-i get virtualmachineinstances
  --subresource=console` probably needs the `subresources.kubevirt.io` group
  to return `yes`.
- Week 23 day 3: `vm/<name>/<namespace>` versus `vm/<name>.<namespace>` target
  form for `virtctl port-forward` and `ssh` on v1.10.
- Week 24 day 5: whether a halted VM's template DataVolume exists before start.
  Day 6: whether a restore leaves DataVolumes behind.
- Week 25 day 5: whether K3s's NetworkPolicy controller lets the kubelet's
  readiness probe through to rocky1.
- Week 27 day 3, week 28 day 4: Argo CD and `istioctl analyze` output wording.
- Week 30 day 2: on a fresh rocky1, cloud-init's `dnf install nginx` may hit the
  `allow-dns` egress block; also confirm the `/data` fstab step.
- Week 31 day 5: whether helm provider 3.x reports a missing chart version at
  plan or at apply. Week 32 day 2, week 34 day 4: restoring Secrets from
  `kubectl get -o yaml` may need `resourceVersion` and `uid` removed.
- Week 33 day 5: whether Terragrunt merges `after_hook`s by name when the unit
  has its own `terraform` block.
- Weeks 1, 34: K3s node roles may no longer include `master`.
- Weeks 9-14: a full `HA=1` rebuild runs the new add-ons stage unattended
  (the host resolves `cp.lab`, `etcd-cp1` exists by stage 7, the etcd tarball
  URL works for the version read from the image, `/mnt/backups` mounts on a
  fresh `cp1`). metrics-server v0.9.2 works on v1.36 and v1.37 with
  `--kubelet-insecure-tls`. csi-driver-nfs chart 4.13.6 installs cleanly.
- Week 14 day 1: the lab-k3s reinstall's kubeconfig clean-up and merge.
- Week 21 `wronghost`, week 28 day 4: what Istio 1.32 writes to
  `status.parents` for a parentRef to a missing Service, whether patching the
  parentRef in place leaves a stale entry, and the `color="red"`/`"black"`
  patterns in your Bookinfo version. Weeks 28 and 29 rely on `istioctl
  analyze` catching a missing parent; weeks 20 and 21 only say it may. If it
  doesn't, week 29's pre-merge check needs another way to catch it.

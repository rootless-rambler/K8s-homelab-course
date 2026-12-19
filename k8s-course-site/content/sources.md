---
title: Sources
lede: The CNCF CKA page was opened in full. Other figures come from search results, so confirm exam details on the official pages before booking.
---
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
- [Terraform documentation](https://developer.hashicorp.com/terraform/language): language, CLI, state, backends and modules for Terraform 1.x
- [Install Terraform](https://developer.hashicorp.com/terraform/install): the HashiCorp RPM repository used for Rocky Linux
- [Terraform kubernetes backend](https://developer.hashicorp.com/terraform/language/backend/kubernetes): state in a Secret, locking with a Lease
- [OpenTofu documentation](https://opentofu.org/docs/): the open-source fork; `tofu` is a drop-in replacement for `terraform`
- [OpenTofu migration guide](https://opentofu.org/docs/intro/migration/): moving an existing Terraform project to OpenTofu
- [Terragrunt documentation](https://docs.terragrunt.com/getting-started/quick-start/): units, `root.hcl`, `include`, `dependency` and the `run` command
- [Terragrunt CLI redesign](https://docs.terragrunt.com/migrate/cli-redesign/): `run --all` replaces `run-all`, flag and environment variable renames
- [Migrating from a root terragrunt.hcl](https://docs.terragrunt.com/migrate/migrating-from-root-terragrunt-hcl/): why the root file is now `root.hcl`
- [Terraform provider for libvirt](https://github.com/dmacvicar/terraform-provider-libvirt): the v0.9 rewrite and its migration notes; registry docs at [dmacvicar/libvirt](https://registry.terraform.io/providers/dmacvicar/libvirt/latest/docs)
- [Helm provider](https://registry.terraform.io/providers/hashicorp/helm/latest/docs) and its [v3 upgrade guide](https://github.com/hashicorp/terraform-provider-helm/blob/main/docs/guides/v3-upgrade-guide.md): the attribute syntax used in phase 8
- [TFLint](https://github.com/terraform-linters/tflint): the linter used in the phase 8 checks

## Inside this site

- [Week 1: K3s basics, day by day](#week-1): create the `k8s-lab` repo, install K3s on Rocky Linux 10, then pods, Deployments, Services, Ingress, config, probes and storage
- [Homelab baseline](#baseline): host sizing, CIDR and address plan, the NFS export and the nested virtualisation check
- [Git workflow](#git): the ideas behind the git commands, the `k8s-lab` house rules, branches, tags and commit prefixes

## Repo layout and drill paths

Every week page uses the same `k8s-lab` layout: `notes/`, `phase-NN-name/`, `clusters/`, `apps/`, `infra/`, `iac/` and `drills/`. Drill tasks live in `drills/<domain>/` and their solutions in `drills/solutions/<domain>/`, for example `drills/cka-core/` and `drills/solutions/cka-core/`.

## About the week pages

The week pages were written for this course from the course outline, the official documentation for each project, and the lab layout above. Commands, manifests and Terraform code are starting points: versions move quickly, so check each project's docs for the release you install, and treat any version number written as "check the current version" as exactly that.

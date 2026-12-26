---
phase: 4
name: CKA exam
weeks: Weeks 13 to 15
span: 3
cluster: lab-kubeadm
title: Speed and accuracy under exam conditions, then sit the CKA
art: p4
cka: yes
links: cka tips hand
---
Turn what you know into speed and accuracy under exam conditions, then sit the exam.

## Intro
The exam is online and proctored, entirely hands-on at a command line, and gives you 2 hours. The Linux Foundation says it has 15 to 20 performance-based tasks, a 66% passing score, results by email within 24 hours, and a certification valid for 2 years. It lists the exam at $445, billed in USD, with one retake included; check the current price when you book. Its CKA page and candidate instructions name the Kubernetes version the exam environment runs (v1.37 when this was written, aligned to each new minor within about 4 to 8 weeks of its release), so match your practice cluster to it. A registration that includes the killer.sh simulator gives two attempts, each open for 36 hours from activation: check that yours does.

## Concepts: What you need to understand

### Exam habits
The CKA is scored on results, and it spans several clusters, so every task starts the same way: run the `kubectl config use-context` line first, then read, do and verify. Take the quick, certain tasks first and flag long ones for later. Troubleshooting is 30% of the marks, so do not leave it to the last minutes. Always check the outcome (for example that pods are `Running`), not just that your command ran.

**Taught in:** [Week 13, Day 1](#week-13), [Week 14, Day 4](#week-14)

Docs: tips

### Generate, don't type
You rarely type YAML from scratch. Imperative commands with `$do` (a shortcut for `--dry-run=client -o yaml`) print a correct skeleton in seconds, and you edit only what the task changes. A few objects (PV, PVC, NetworkPolicy) have no `kubectl create` shortcut, so you copy an example from the docs and trim it.

**Taught in:** [Week 2, Day 4](#week-2), [Week 13, Day 1](#week-13)

Docs: qref

### Use the docs like a pro
The exam is open-book, but only for approved sites: the Kubernetes docs and their search, the Kubernetes blog, the Helm docs, the task's Quick Reference box and, for the CKA, the Gateway API docs. Speed comes from knowing which page holds what ("etcd backup", "networkpolicy", "kubeadm upgrade", "pvc"), then copying the example and trimming it.

**Taught in:** [Week 7, Day 5](#week-7), [Week 13, Day 5](#week-13)

Docs: kdocs

### Review is where you improve
After each simulator run, list every task you missed or ran slowly, why it went wrong and the faster way. Each miss is a knowledge gap, a speed problem, a reading slip or a missed verification, and each needs a different cure. That list becomes your plan for the next week.

**Taught in:** [Week 14, Day 6](#week-14), [Week 15, Day 1](#week-15)

Docs: killer tips

## Commands: Commands and manifests

Every task begins with the context line printed in the task text. It looks like this (the name changes per task):

```bash First line of every task
kubectl config use-context NAME
```

On exam hosts the `k` alias is usually already set; check before you type it:

```bash Is the alias already there?
type k
```

```bash Exam shell setup (first two minutes)
alias k=kubectl
source <(kubectl completion bash)
complete -o default -F __start_kubectl k
export do="--dry-run=client -o yaml"
export now="--force --grace-period=0"
printf 'set expandtab tabstop=2 shiftwidth=2 autoindent number\n' >> ~/.vimrc
```

```bash Fast patterns
k run tmp --rm -it --image=busybox:stable --restart=Never -- wget -qO- -T2 http://web.shop
k create deploy api --image=nginx:1.27 $do > api.yaml && vi api.yaml
k get po -A -o wide | grep -v Running
k delete po stuck $now
k get po web -o jsonpath='{.spec.containers[*].image}'
k explain pod.spec.containers.livenessProbe
```

## Gate: Sit the CKA
When you pass, tag the repo `cka-passed` and add a short write-up of what the exam covered to `notes/`.

## Quiz: Check yourself
1. What do you do first on every exam task?
   - [x] Run the use-context command the task gives
   - [ ] Open the docs
   - [ ] Check node status
   - [ ] Write the YAML
   Why: Tasks run on different clusters. Perfect work on the wrong cluster scores zero.
2. A task asks for a Deployment. How do you know you're done?
   - [x] Check its Pods are Running and Ready
   - [ ] kubectl apply printed "created"
   - [ ] The YAML passes kubectl explain
   - [ ] You flagged it
   Why: "Created" only means the API accepted it. Verify the outcome.
3. You budgeted 6 minutes for a task and are still stuck at minute 9. Best move?
   - [x] Flag it, move on, come back at the end
   - [ ] Keep going until it works
   - [ ] Skip all remaining troubleshooting
   - [ ] Restart the exam terminal
   Why: Quick, certain points first; partial credit may still be available when you return.

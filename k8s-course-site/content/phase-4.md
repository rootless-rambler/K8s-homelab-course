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
The exam is online and proctored, entirely hands-on at a command line, and gives you 2 hours. It costs $445 including one free retake. Third-party guides report 15 to 20 tasks and a 66% passing score, and describe killer.sh simulator sessions bundled with the purchase: confirm all of that in the candidate handbook when you book. Check the Linux Foundation FAQ for the Kubernetes version the exam uses and match your practice cluster to it.

## Concepts: What you need to understand

### Exam habits
- The exam uses several clusters. Run the `kubectl config use-context` command at the top of each task before anything else.
- Do the quick, certain tasks first and flag the long ones for later.
- Troubleshooting is 30%, so don't leave it to the last minutes.
- Verify each result, for example that pods are `Running`, not just that your command succeeded.
Docs: tips

### Generate, don't type
Imperative commands with `$do` produce correct YAML skeletons in seconds; edit only the fields the task asks for. Know which objects have no `kubectl create` shortcut (PV, PVC, NetworkPolicy) and bookmark doc pages for them.
Docs: qref

### Use the docs like a pro
Only kubernetes.io docs are allowed. Practise its search: "networkpolicy", "etcd backup", "kubeadm upgrade", "pvc". Copy the example, then trim it.
Docs: kdocs

### Review is where you improve
After each simulator run, list every task you missed or ran slowly, why, and the faster way. That list is your week 15 plan.
Docs: killer kc

## Commands: Commands and manifests

```bash Exam shell setup (first two minutes)
alias k=kubectl                       # usually preset; check with: type k
source <(kubectl completion bash)
complete -o default -F __start_kubectl k
export do="--dry-run=client -o yaml"
export now="--force --grace-period=0"
cat >> ~/.vimrc <<'EOF'
set expandtab tabstop=2 shiftwidth=2 autoindent number
EOF
```

```bash Fast patterns
k run tmp --rm -it --image=busybox:1.36 -- wget -qO- -T 2 http://web.shop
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
3. A 9-minute task is stuck at minute 6. Best move?
   - [x] Flag it, move on, come back at the end
   - [ ] Keep going until it works
   - [ ] Skip all remaining troubleshooting
   - [ ] Restart the exam terminal
   Why: Quick, certain points first; partial credit may still be available when you return.

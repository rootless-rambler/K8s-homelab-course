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
- The exam uses several clusters. Run the `kubectl config use-context` command at the top of each task before anything else.
- Do the quick, certain tasks first and flag the long ones for later.
- Troubleshooting is 30%, so don't leave it to the last minutes.
- Verify each result, for example that pods are `Running`, not just that your command succeeded.
- **How to learn this:**
  - **Anchor:** Every task is scored on its result, so the routine is context, read, do, verify.
  - **Inspect or break:** Run a mock with the context line skipped on one task and see the cost. Time how long you spend deciding what to do next.
  - **Recall check:** Say your first-ten-minutes routine aloud with no notes.
  - **Log it:** Record each lost point and its cause in `notes/mistakes.md`.
Docs: tips

### Generate, don't type
Imperative commands with `$do` produce correct YAML skeletons in seconds; edit only the fields the task asks for. Know which objects have no `kubectl create` shortcut (PV, PVC, NetworkPolicy) and bookmark doc pages for them.
- **How to learn this:**
  - **Anchor:** Let `kubectl` write the skeleton and edit only what the task changes.
  - **Inspect or break:** Time a Deployment by hand and with `$do`, then try the same for a PV, which has no generator, and find its docs page.
  - **Recall check:** Write `$do` and `$now` and the Pod, Deployment and Job generators from memory.
  - **Log it:** Note each object you couldn't generate and the docs page that fixed it in `notes/docs-map.md`.
Docs: qref

### Use the docs like a pro
The Linux Foundation lists the allowed resources: the Kubernetes documentation (including its search, but not external search results), the Kubernetes blog, the Helm documentation, the task's own Quick Reference box and, for the CKA only, the Gateway API documentation. Practise the kubernetes.io search: "networkpolicy", "etcd backup", "kubeadm upgrade", "pvc". Copy the example, then trim it.
- **How to learn this:**
  - **Anchor:** The docs are an open-book resource with a search box; speed comes from knowing the page names.
  - **Inspect or break:** Run the 20-second docs race from week 13 and time each lookup.
  - **Recall check:** Name the page for etcd backup, NetworkPolicy, PV hostPath and kubeadm upgrade without searching.
  - **Log it:** Keep slow lookups in `notes/docs-map.md`.
Docs: kdocs

### Review is where you improve
After each simulator run, list every task you missed or ran slowly, why, and the faster way. That list is your week 15 plan.
- **How to learn this:**
  - **Anchor:** Each miss is knowledge, speed, reading or verification, and each has a different cure.
  - **Inspect or break:** Redo every missed task without the solution before comparing.
  - **Recall check:** List your top five weaknesses by exam weight with no notes.
  - **Log it:** Record the classification in `notes/killer-1.md` and `notes/killer-2.md`.
Docs: killer tips

## Commands: Commands and manifests

```bash Exam shell setup (first two minutes)
alias k=kubectl                       # pre-configured on exam hosts; check with: type k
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

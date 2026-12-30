---- MODULE ExecutionFaults ----
\* Fault-aware lifecycle of an Infracture Execution (ADR 0040, #231).
\* Models two dependent components (x depends on y), asynchronous apply/revert outside the row lock,
\* the 60-second recovery window, and Stop/TimeLimit/Restart interleavings.
EXTENDS Naturals, FiniteSets, Sequences

CONSTANTS
    StartingCountsAsRecovered,
    StartStartsDeps,
    PendingBlocksWindow,
    AllowCleanupWhileBusy

Comp == {"x", "y"}

VARIABLES phase, desired, cause, resources, released, trouble, backendUp, up, fault, window, pc, seen, grace
vars == <<phase, desired, cause, resources, released, trouble, backendUp, up, fault, window, pc, seen, grace>>

Init ==
    /\ phase = "none"
    /\ desired = "STOPPED"
    /\ cause = "none"
    /\ resources = "none"
    /\ released = TRUE
    /\ trouble = FALSE
    /\ backendUp = TRUE
    /\ up = [c \in Comp |-> "down"]
    /\ fault = [c \in Comp |-> "none"]
    /\ window = "closed"
    /\ pc = "idle"
    /\ seen = [c \in Comp |-> "down"]
    /\ grace = FALSE

Rank(c) == IF c = "none" THEN 0 ELSE IF c \in {"stop", "limit"} THEN 1 ELSE IF c = "failure" THEN 2 ELSE 3
NewCause(c) == IF Rank(c) <= Rank(cause) THEN cause ELSE c
Final == IF cause \in {"stop", "limit"} THEN "COMPLETED" ELSE IF cause = "failure" THEN "FAILED" ELSE "INTERRUPTED"

Applied == \E c \in Comp : fault[c] \in {"active", "reverting"}
AllUp(state) == \A c \in Comp : state[c] = "up"

UserRun ==
    /\ backendUp /\ released
    /\ phase' = "RESERVED"
    /\ desired' = "RUNNING"
    /\ cause' = "none"
    /\ released' = FALSE
    /\ trouble' = FALSE
    /\ UNCHANGED <<resources, backendUp, up, fault, window, pc, seen, grace>>

PlanCompiled ==
    /\ backendUp /\ phase = "RESERVED" /\ desired = "RUNNING"
    /\ phase' = "STARTING"
    /\ UNCHANGED <<desired, cause, resources, released, trouble, backendUp, up, fault, window, pc, seen, grace>>

UpSucceeds ==
    /\ backendUp /\ phase = "STARTING"
    /\ phase' = "RUNNING"
    /\ resources' = "some"
    /\ up' = [c \in Comp |-> "up"]
    /\ seen' = [c \in Comp |-> "up"]
    /\ UNCHANGED <<desired, cause, released, trouble, backendUp, fault, window, pc, grace>>

UpFails ==
    /\ backendUp /\ phase = "STARTING"
    /\ phase' = "STOPPING"
    /\ desired' = "STOPPED"
    /\ cause' = NewCause("failure")
    /\ resources' = "some"
    /\ trouble' = TRUE
    /\ UNCHANGED <<released, backendUp, up, fault, window, pc, seen, grace>>

UserStop ==
    /\ backendUp /\ phase \in {"RESERVED", "STARTING", "RUNNING"} /\ desired = "RUNNING"
    /\ desired' = "STOPPED"
    /\ cause' = NewCause("stop")
    /\ UNCHANGED <<phase, resources, released, trouble, backendUp, up, fault, window, pc, seen, grace>>

TimeLimitReached ==
    /\ backendUp /\ phase = "RUNNING"
    /\ desired' = "STOPPED"
    /\ cause' = NewCause("limit")
    /\ UNCHANGED <<phase, resources, released, trouble, backendUp, up, fault, window, pc, seen, grace>>

StartCancelled ==
    /\ backendUp /\ phase = "STARTING" /\ desired = "STOPPED"
    /\ phase' = "STOPPING"
    /\ resources' = "some"
    /\ UNCHANGED <<desired, cause, released, trouble, backendUp, up, fault, window, pc, seen, grace>>

\* Request a STOP fault on component c (allowed even if c is already down).
RequestFault(c) ==
    /\ backendUp /\ phase = "RUNNING" /\ desired = "RUNNING"
    /\ fault[c] = "none"
    /\ fault' = [fault EXCEPT ![c] = "pending"]
    /\ UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, up, window, pc, seen, grace>>

\* Request ending an ACTIVE fault on component c.
RequestEndFault(c) ==
    /\ backendUp /\ phase = "RUNNING" /\ desired = "RUNNING"
    /\ fault[c] = "active"
    /\ fault' = [fault EXCEPT ![c] = "reverting"]
    /\ UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, up, window, pc, seen, grace>>

BeginApply(c) ==
    /\ backendUp /\ phase = "RUNNING" /\ pc = "idle" /\ fault[c] = "pending"
    /\ pc' = "apply_" \o c
    /\ UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, up, fault, window, seen, grace>>

\* Kill succeeds: component is down, fault becomes active, any open recovery window clears.
FinishApplyOk(c) ==
    /\ backendUp /\ pc = "apply_" \o c
    /\ IF ~AllowCleanupWhileBusy /\ (phase # "RUNNING" \/ fault[c] # "pending")
       THEN /\ pc' = "idle"
            /\ UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, up, fault, window, seen, grace>>
       ELSE /\ up' = [up EXCEPT ![c] = "down"]
            /\ fault' = [fault EXCEPT ![c] = "active"]
            /\ window' = "closed"
            /\ grace' = FALSE
            /\ pc' = "idle"
            /\ UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, seen>>

\* Kill fails (or container missing): fault becomes FAILED (mapped to none), recovery window untouched.
FinishApplyFail(c) ==
    /\ backendUp /\ pc = "apply_" \o c
    /\ pc' = "idle"
    /\ fault' = IF fault[c] = "pending" THEN [fault EXCEPT ![c] = "none"] ELSE fault
    /\ UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, up, window, seen, grace>>

BeginRevert(c) ==
    /\ backendUp /\ phase = "RUNNING" /\ pc = "idle" /\ fault[c] = "reverting"
    /\ pc' = "revert_" \o c
    /\ UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, up, fault, window, seen, grace>>

\* Start component c (ok = TRUE -> ENDED with c starting; ok = FALSE -> FAILED with c still down).
FinishRevert(c, ok) ==
    /\ backendUp /\ pc = "revert_" \o c
    /\ LET otherFaults == {d \in Comp : d # c /\ fault[d] \in
               (IF PendingBlocksWindow THEN {"pending", "active", "reverting"} ELSE {"active", "reverting"})}
           otherApplied == {d \in Comp : d # c /\ fault[d] \in {"active", "reverting"}}
           nextUp == IF ~ok THEN up
                     ELSE IF StartStartsDeps /\ c = "x" /\ up["y"] = "down"
                     THEN [up EXCEPT !["x"] = "starting", !["y"] = "starting"]
                     ELSE [up EXCEPT ![c] = "starting"]
       IN IF ~AllowCleanupWhileBusy /\ (phase # "RUNNING" \/ fault[c] # "reverting")
          THEN /\ pc' = "idle"
               /\ UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, up, fault, window, seen, grace>>
          ELSE /\ up' = nextUp
               /\ fault' = [fault EXCEPT ![c] = "none"]
               /\ window' = IF phase = "RUNNING" /\ otherFaults = {} THEN "open" ELSE window
               /\ grace' = (phase = "RUNNING" /\ otherApplied = {} /\ ~AllUp(nextUp))
               /\ pc' = "idle"
               /\ UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, seen>>

\* Physical state changes while running.
ComponentFalls(c) ==
    /\ backendUp /\ phase = "RUNNING" /\ up[c] # "down"
    /\ up' = [up EXCEPT ![c] = "down"]
    /\ UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, fault, window, pc, seen, grace>>

ComponentRecovers(c) ==
    /\ backendUp /\ phase = "RUNNING" /\ up[c] = "starting"
    /\ LET nextUp == [up EXCEPT ![c] = "up"]
       IN /\ up' = nextUp
          /\ grace' = IF AllUp(nextUp) THEN FALSE ELSE grace
    /\ UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, fault, window, pc, seen>>

WindowTimerExpires ==
    /\ backendUp /\ phase = "RUNNING" /\ window = "open"
    /\ window' = "expired"
    /\ grace' = FALSE
    /\ UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, up, fault, pc, seen>>

BeginWatch ==
    /\ backendUp /\ phase = "RUNNING" /\ pc = "idle"
    /\ pc' = "watching"
    /\ seen' = up
    /\ UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, up, fault, window, grace>>

DecideWatch ==
    /\ backendUp /\ phase = "RUNNING" /\ pc = "watching"
    /\ pc' = "idle"
    /\ LET recovered == \A c \in Comp : seen[c] = "up" \/ (StartingCountsAsRecovered /\ seen[c] = "starting")
       IN IF Applied
          THEN UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, up, fault, window, seen, grace>>
          ELSE IF window = "open"
          THEN /\ window' = IF recovered THEN "closed" ELSE "open"
               /\ UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, up, fault, seen, grace>>
          ELSE IF window = "expired"
          THEN IF AllUp(seen)
               THEN /\ window' = "closed"
                    /\ UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, up, fault, seen, grace>>
               ELSE /\ desired' = "STOPPED"
                    /\ cause' = NewCause("failure")
                    /\ trouble' = TRUE
                    /\ UNCHANGED <<phase, resources, released, backendUp, up, fault, window, seen, grace>>
          ELSE IF \E c \in Comp : seen[c] = "down"
               THEN /\ desired' = "STOPPED"
                    /\ cause' = NewCause("failure")
                    /\ trouble' = TRUE
                    /\ UNCHANGED <<phase, resources, released, backendUp, up, fault, window, seen, grace>>
               ELSE UNCHANGED <<phase, desired, cause, resources, released, trouble, backendUp, up, fault, window, seen, grace>>

\* beginStopping() closes all open faults and clears recovery_deadline_at atomically.
CleanupBegins ==
    /\ backendUp /\ desired = "STOPPED" /\ phase \in {"RESERVED", "RUNNING"}
    /\ (AllowCleanupWhileBusy \/ pc = "idle")
    /\ phase' = "STOPPING"
    /\ fault' = [c \in Comp |-> "none"]
    /\ window' = "closed"
    /\ grace' = FALSE
    /\ UNCHANGED <<desired, cause, resources, released, trouble, backendUp, up, pc, seen>>

CleanupSucceeds ==
    /\ backendUp /\ phase = "STOPPING"
    /\ phase' = Final
    /\ resources' = "none"
    /\ released' = TRUE
    /\ up' = [c \in Comp |-> "down"]
    /\ UNCHANGED <<desired, cause, trouble, backendUp, fault, window, pc, seen, grace>>

BackendCrashes ==
    /\ backendUp
    /\ backendUp' = FALSE
    /\ phase' = IF released THEN phase ELSE "INTERRUPTED"
    /\ resources' = IF phase = "STARTING" THEN "some" ELSE resources
    /\ pc' = "idle"
    /\ UNCHANGED <<desired, cause, released, trouble, up, fault, window, seen, grace>>

BackendRestarts ==
    /\ ~backendUp
    /\ backendUp' = TRUE
    /\ phase' = IF released THEN phase ELSE "STOPPING"
    /\ desired' = IF released THEN desired ELSE "STOPPED"
    /\ cause' = IF released THEN cause ELSE NewCause("crash")
    /\ trouble' = IF released THEN trouble ELSE TRUE
    /\ fault' = IF released THEN fault ELSE [c \in Comp |-> "none"]
    /\ window' = IF released THEN window ELSE "closed"
    /\ grace' = FALSE
    /\ pc' = "idle"
    /\ UNCHANGED <<resources, released, up, seen>>

Next ==
    \/ UserRun \/ PlanCompiled \/ UpSucceeds \/ UpFails \/ UserStop \/ TimeLimitReached
    \/ StartCancelled \/ CleanupBegins \/ CleanupSucceeds \/ BackendCrashes \/ BackendRestarts
    \/ BeginWatch \/ DecideWatch \/ WindowTimerExpires
    \/ \E c \in Comp :
        \/ RequestFault(c) \/ RequestEndFault(c)
        \/ BeginApply(c) \/ FinishApplyOk(c) \/ FinishApplyFail(c)
        \/ BeginRevert(c) \/ FinishRevert(c, TRUE) \/ FinishRevert(c, FALSE)
        \/ ComponentFalls(c) \/ ComponentRecovers(c)

FinishDocker == \E c \in Comp :
    FinishApplyOk(c) \/ FinishApplyFail(c) \/ FinishRevert(c, TRUE) \/ FinishRevert(c, FALSE)

Spec ==
    /\ Init
    /\ [][Next]_vars
    /\ WF_vars(WindowTimerExpires)
    /\ WF_vars(FinishDocker)
    /\ SF_vars(BeginWatch)
    /\ WF_vars(DecideWatch)

\* Safety invariants
ReleasedLeavesNothing == released => resources = "none"
TroubleIsNeverSuccess == phase = "COMPLETED" => ~trouble
ActiveMeansStopped    == \A c \in Comp : fault[c] = "active" => up[c] = "down"
NoWindowDuringFault   == Applied => window = "closed"
NothingOpenAfterStop  == (phase = "STOPPING" \/ released) =>
                           window = "closed" /\ \A c \in Comp : fault[c] = "none"

\* Action property: DecideWatch never fails the execution while an applied fault or recovery grace is active.
NoEarlyFailure ==
    [][(phase = "RUNNING" /\ pc = "watching" /\ pc' = "idle" /\ trouble' /\ ~trouble) => (~grace /\ ~Applied)]_vars

\* Liveness: an open recovery window always closes or triggers stopping, and an expired window with a
\* down component eventually asks to stop the execution.
WindowEnds == (window = "open") ~> (window # "open" \/ phase # "RUNNING")
ExpiredEndsRun == (phase = "RUNNING" /\ window = "expired" /\ ~AllUp(up)) ~> (desired = "STOPPED" \/ AllUp(up) \/ Applied \/ phase # "RUNNING")
====

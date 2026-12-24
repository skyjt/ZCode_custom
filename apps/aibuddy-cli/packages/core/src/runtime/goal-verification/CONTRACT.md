# Goal verification progress

The main Agent runtime owns the decision to resume work. Read the active target's newest verification from the session projection. Only on cold start, when that target has no live verification, consult the existing ordered session entries. Return its iteration and whether the previous verification was inconclusive. Consumers must recheck before continuing that goal. No task, credential, text or additional cache is persisted here. Read failures propagate. A caller may never infer completion from the absence of a record.

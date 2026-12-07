function modelQueueStatus(result) {
  if (result.modelRequired) return "model-required";
  if (result.busy) return "queued";
  return result.ready ? "ready" : "error";
}

function wakeModelTasks(queue, updateTask) {
  const waiting = queue.filter(item => item.status === "model-required");
  for (const item of waiting) updateTask(item, "queued");
  return waiting.length > 0;
}

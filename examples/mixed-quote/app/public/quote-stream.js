// A classic script can start the first module before the parser reaches EOF.
{
  const script = document.currentScript;
  if (script.dataset.entry) {
    import(script.dataset.entry);
  } else {
    // Only a complete repeated section has this trailing script.
    for (const host of script.previousElementSibling.querySelectorAll('[defer-hydration]'))
      host.removeAttribute('defer-hydration');
  }
}

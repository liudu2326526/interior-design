/* Keep editing tools reachable in a narrow toolbar without duplicating their controls. */
(() => {
  'use strict';
  const compact = document.querySelector('#toolbarCompactTools');
  const choices = document.querySelector('#toolbarCompactChoices');
  const trigger = compact.querySelector('summary');
  const commands = ['#tools', '#toolbarMepCommands'].map(selector => document.querySelector(selector));
  const positions = commands.map(group => {
    const position = document.createComment('toolbar command position');
    group.before(position);
    return position;
  });
  const narrow = matchMedia('(max-width:700px)');
  const phone = matchMedia('(max-width:480px)');
  const history = document.querySelector('#toolbarHistory');
  const preferences = document.querySelector('.toolbar-preferences');
  const historyPosition = document.createComment('history position');
  history.before(historyPosition);

  function arrangeHistory(){
    if (phone.matches) preferences.prepend(history);
    else historyPosition.after(history);
  }
  phone.addEventListener('change', arrangeHistory);
  arrangeHistory();

  function arrange(){
    const focused = document.activeElement;
    const focusInCommands = commands.some(group => group.contains(focused));
    compact.open = false;
    commands.forEach((group, index) => {
      if (narrow.matches) choices.append(group);
      else positions[index].after(group);
    });
    if (focusInCommands) (narrow.matches ? trigger : focused).focus({preventScroll:true});
  }

  compact.addEventListener('click', event => {
    const command = event.target.closest('#toolbarCompactChoices button');
    if (!command || command.disabled) return;
    compact.open = false;
    if (document.activeElement === command) trigger.focus({preventScroll:true});
  });
  narrow.addEventListener('change', arrange);
  arrange();
})();

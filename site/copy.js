// Copy buttons: <button class="copy" data-copy="element-id"> copies that element's text.
document.querySelectorAll('[data-copy]').forEach(function (button) {
  button.addEventListener('click', function () {
    var text = document.getElementById(button.getAttribute('data-copy')).textContent;
    navigator.clipboard.writeText(text).then(function () {
      button.textContent = 'Copied';
      setTimeout(function () { button.textContent = 'Copy'; }, 1600);
    }, function () {
      button.textContent = 'Select and copy';
    });
  });
});

[...document.querySelectorAll('canvas')].map(c=>c.parentElement.id+':'+c.width+'x'+c.height+':'+c.offsetWidth).join(' | ') + ' status=' + document.getElementById('status').textContent

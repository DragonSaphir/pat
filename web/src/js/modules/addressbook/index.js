import $ from 'jquery';
import { filterEntries, paginate } from './list.js';

export class AddressBook {
  constructor(composer) {
    this.composer = composer;
    this.contacts = [];
    this.selected = new Set();
    this.editing = null;
    this.activeSection = 'contacts';
    this.groups = [];
    this.editingGroup = null;
    this.groupEditorRequest = 0;
    this.listState = {
      contacts: { query: '', size: '10', page: 0 },
      groups: { query: '', size: '10', page: 0 },
    };
    this.listRequests = { contacts: 0, groups: 0 };
  }

  init() {
    $('#addressbook_contacts_tab').on('click', () => this.switchSection('contacts'));
    $('#addressbook_groups_tab').on('click', () => this.switchSection('groups'));
    $('#addressbook_search').on('input', (event) => {
      const state = this.listState[this.activeSection];
      state.query = event.currentTarget.value;
      state.page = 0;
      this.renderActiveSection();
    });
    $('#addressbook_page_size').on('change', (event) => {
      const state = this.listState[this.activeSection];
      state.size = event.currentTarget.value;
      state.page = 0;
      this.renderActiveSection();
    });
    $('#addressbook_prev').on('click', () => this.changePage(-1));
    $('#addressbook_next').on('click', () => this.changePage(1));
    $('#addressbook_group_add').on('click', () => this.openGroupEditor());
    $('#addressbook_group_form').on('submit', (event) => {
      event.preventDefault();
      this.saveGroup();
    });
    $('#addressbook_group_table tbody')
      .on('click', '.group-edit', (event) => {
        this.openGroupEditor($(event.currentTarget).closest('tr').data('groupId'));
      })
      .on('click', '.group-delete', (event) => {
        this.removeGroup($(event.currentTarget).closest('tr').data('groupId'));
      })
      .on('click', '.group-compose', (event) => {
        this.composeGroup($(event.currentTarget).closest('tr').data('groupId'));
      });

    $('#addressbook_add').on('click', () => this.openEditor());
    $('#addressbook_form').on('submit', (event) => {
      event.preventDefault();
      this.save();
    });
    $('#addressbook_select_all').on('change', (event) => {
      // Only select the contacts on the current (filtered) page.
      // Keep explicitly selected contacts on other pages.
      this.getPage('contacts').items.forEach((contact) => {
        if (event.currentTarget.checked) {
          this.selected.add(contact.callsign);
        } else {
          this.selected.delete(contact.callsign);
        }
      });
      this.render();
    });
    $('#addressbook_clear_selection').on('click', () => {
      this.selected.clear();
      this.render();
    });
    $('#addressbook_compose_selected').on('click', () => {
      this.compose(this.contacts.filter((contact) => this.selected.has(contact.callsign)).map((contact) => contact.callsign));
    });

    $('#addressbook_table tbody')
      .on('change', '.addressbook-select', (event) => {
        const callsign = $(event.currentTarget).closest('tr').data('callsign');
        if (event.currentTarget.checked) {
          this.selected.add(callsign);
        } else {
          this.selected.delete(callsign);
        }
        this.updateSelection();
      })
      .on('click', '.addressbook-edit', (event) => {
        this.openEditor($(event.currentTarget).closest('tr').data('callsign'));
      })
      .on('click', '.addressbook-delete', (event) => {
        this.remove($(event.currentTarget).closest('tr').data('callsign'));
      })
      .on('click', '.addressbook-compose', (event) => {
        this.compose([$(event.currentTarget).closest('tr').data('callsign')]);
      });
  }

  show() {
    $('#folder').hide();
    $('#addressbook').show();
    this.switchSection(this.activeSection);
  }

  hide() {
    this.groupEditorRequest++;
    $('#addressbook').hide();
    $('#folder').show();
  }

  switchSection(section) {
    this.activeSection = section;
    this.groupEditorRequest++;
    const groups = section === 'groups';
    $('#addressbook_contacts_tab').toggleClass('active', !groups).attr('aria-pressed', String(!groups));
    $('#addressbook_groups_tab').toggleClass('active', groups).attr('aria-pressed', String(groups));
    $('#addressbook_contacts, #addressbook_add').toggle(!groups);
    $('#addressbook_groups, #addressbook_group_add').toggle(groups);
    $('#addressbook_error').hide();
    const state = this.listState[section];
    $('#addressbook_search')
      .val(state.query)
      .attr('placeholder', groups ? 'Gruppenname oder Empfänger suchen...' : 'Rufzeichen oder Name suchen...')
      .attr('aria-label', groups ? 'Gruppen durchsuchen' : 'Adressbuch durchsuchen');
    $('#addressbook_page_size').val(state.size);
    this.renderActiveSection();
    if (groups) {
      this.loadGroups();
    } else {
      this.load();
    }
  }

  getPage(section) {
    const state = this.listState[section];
    const entries = section === 'contacts'
      ? filterEntries(this.contacts, state.query, (contact) => [contact.callsign, contact.name])
      : filterEntries(this.groups, state.query, (group) => [group.name, ...group.callsigns]);
    const result = paginate(entries, state.page, state.size);
    state.page = result.page;
    return result;
  }

  renderActiveSection() {
    if (this.activeSection === 'groups') {
      this.renderGroups();
    } else {
      this.render();
    }
  }

  changePage(change) {
    this.listState[this.activeSection].page += change;
    this.renderActiveSection();
  }

  updatePagination(section, result) {
    if (this.activeSection !== section) return;
    $('#addressbook_page_info').text(
      result.total ? result.first + '–' + result.last + ' von ' + result.total + ' Einträgen' : '0 Einträge'
    );
    $('#addressbook_prev').toggle(result.page > 0);
    $('#addressbook_next').toggle(result.page + 1 < result.pages);
  }

  showError(message) {
    $('#addressbook_error').text(message).show();
  }

  load() {
    const request = ++this.listRequests.contacts;
    $.getJSON('/api/addressbook')
      .done((contacts) => {
        if (this.listRequests.contacts !== request) return;
        this.contacts = contacts;
        const known = new Set(contacts.map((contact) => contact.callsign));
        this.selected = new Set([...this.selected].filter((call) => known.has(call)));
        if (this.activeSection !== 'contacts') return;
        $('#addressbook_error').hide();
        this.render();
      })
      .fail((xhr) => {
        if (this.listRequests.contacts === request && this.activeSection === 'contacts') {
          this.showError(xhr.responseText || 'Adressbuch konnte nicht geladen werden.');
        }
      });
  }

  render() {
    const tbody = $('#addressbook_table tbody').empty();
    const result = this.getPage('contacts');
    if (!result.items.length) {
      const message = this.contacts.length ? 'Keine passenden Kontakte gefunden.' : 'Noch keine Kontakte vorhanden.';
      tbody.append($('<tr class="addressbook-empty">').append($('<td colspan="4" class="text-muted">').text(message)));
    }
    result.items.forEach((contact) => {
      const row = $('<tr>').data('callsign', contact.callsign);
      const selection = $('<input type="checkbox" class="addressbook-select">')
        .prop('checked', this.selected.has(contact.callsign))
        .attr('aria-label', contact.callsign + ' markieren');
      row.append($('<td>').append(selection));
      row.append($('<td>').text(contact.callsign));
      row.append($('<td>').text(contact.name));
      const actions = $('<td class="addressbook-actions">');
      [
        ['addressbook-edit', 'pencil', 'Bearbeiten'],
        ['addressbook-delete', 'trash', 'Löschen'],
        ['addressbook-compose', 'envelope', 'E-Mail verfassen'],
      ].forEach(([cssClass, icon, title]) => {
        actions.append(
          $('<button type="button" class="btn btn-default btn-sm">')
            .addClass(cssClass)
            .attr({ title, 'aria-label': title + ': ' + contact.callsign })
            .append($('<span>').addClass('glyphicon glyphicon-' + icon))
        );
      });
      tbody.append(row.append(actions));
    });
    this.updateSelection(result.items);
    this.updatePagination('contacts', result);
  }

  updateSelection(visible = this.getPage('contacts').items) {
    const checked = visible.filter((contact) => this.selected.has(contact.callsign)).length;
    $('#addressbook_selection_label').text('E-Mail an Auswahl (' + this.selected.size + ')');
    $('#addressbook_compose_selected, #addressbook_clear_selection').toggle(this.selected.size > 0);
    $('#addressbook_select_all')
      .prop('disabled', !visible.length)
      .prop('checked', visible.length > 0 && checked === visible.length)
      .prop('indeterminate', checked > 0 && checked < visible.length);
  }

  openEditor(callsign = null) {
    const contact = this.contacts.find((entry) => entry.callsign === callsign);
    this.editing = contact ? contact.callsign : null;
    $('#addressbook_modal_title').text(contact ? 'Kontakt bearbeiten' : 'Kontakt hinzufügen');
    $('#addressbook_callsign').val(contact ? contact.callsign : '');
    $('#addressbook_name').val(contact ? contact.name : '');
    $('#addressbook_form_error').hide();
    $('#addressbook_modal').modal('show');
    $('#addressbook_modal').one('shown.bs.modal', () => $('#addressbook_callsign').focus());
  }

  save() {
    const callsign = $('#addressbook_callsign').val().trim().toUpperCase();
    const name = $('#addressbook_name').val().trim();
    if (!/^[A-Z0-9]{1,10}(?:-[0-9]{1,2})?$/.test(callsign) || !name) {
      $('#addressbook_form_error').text('Bitte ein gültiges Rufzeichen und einen Namen eintragen.').show();
      return;
    }
    const editing = this.editing;
    const url = editing ? '/api/addressbook/' + encodeURIComponent(editing) : '/api/addressbook';
    $('#addressbook_save').prop('disabled', true);
    $.ajax({
      url,
      method: editing ? 'PUT' : 'POST',
      contentType: 'application/json',
      data: JSON.stringify({ callsign, name }),
    }).done(() => {
      if (editing && this.selected.delete(editing)) this.selected.add(callsign);
      $('#addressbook_modal').modal('hide');
      this.load();
    }).fail((xhr) => {
      $('#addressbook_form_error').text(xhr.responseText || 'Speichern fehlgeschlagen.').show();
    }).always(() => $('#addressbook_save').prop('disabled', false));
  }

  remove(callsign) {
    if (!window.confirm('Kontakt ' + callsign + ' wirklich löschen?')) return;
    $.ajax({
      url: '/api/addressbook/' + encodeURIComponent(callsign),
      method: 'DELETE',
    }).done(() => {
      this.selected.delete(callsign);
      this.load();
    }).fail((xhr) => this.showError(xhr.responseText || 'Löschen fehlgeschlagen.'));
  }

  loadGroups() {
    const request = ++this.listRequests.groups;
    $.getJSON('/api/addressbook-groups')
      .done((groups) => {
        if (this.listRequests.groups !== request) return;
        this.groups = groups;
        if (this.activeSection !== 'groups') return;
        $('#addressbook_error').hide();
        this.renderGroups();
      })
      .fail((xhr) => {
        if (this.listRequests.groups === request && this.activeSection === 'groups') {
          this.showError(xhr.responseText || 'Gruppen konnten nicht geladen werden.');
        }
      });
  }

  renderGroups() {
    const tbody = $('#addressbook_group_table tbody').empty();
    const result = this.getPage('groups');
    if (!result.items.length) {
      const message = this.groups.length ? 'Keine passenden Gruppen gefunden.' : 'Noch keine Gruppen vorhanden.';
      tbody.append($('<tr class="addressbook-empty">').append($('<td colspan="3" class="text-muted">').text(message)));
    }
    result.items.forEach((group) => {
      const row = $('<tr>').data('groupId', group.id);
      row.append($('<td>').text(group.name));
      row.append($('<td>').text(group.callsigns.join(', ') || 'Keine Empfänger'));
      const actions = $('<td class="addressbook-actions">');
      [
        ['group-edit', 'pencil', 'Bearbeiten'],
        ['group-delete', 'trash', 'Löschen'],
        ['group-compose', 'envelope', 'E-Mail verfassen'],
      ].forEach(([cssClass, icon, title]) => {
        const button = $('<button type="button" class="btn btn-default btn-sm">')
          .addClass(cssClass)
          .attr({ title, 'aria-label': title + ': ' + group.name })
          .append($('<span>').addClass('glyphicon glyphicon-' + icon));
        if (cssClass === 'group-compose') button.prop('disabled', !group.callsigns.length);
        actions.append(button);
      });
      tbody.append(row.append(actions));
    });
    this.updatePagination('groups', result);
  }

  openGroupEditor(id = null) {
    // Always use the current address book, not an old copy from the other tab.
    const request = ++this.groupEditorRequest;
    const contactsRequest = $.getJSON('/api/addressbook');
    const groupRequest = id
      ? $.getJSON('/api/addressbook-groups/' + encodeURIComponent(id))
      : $.Deferred().resolve(null).promise();
    Promise.all([contactsRequest, groupRequest]).then(([contacts, group]) => {
      if (request !== this.groupEditorRequest || this.activeSection !== 'groups') return;
      this.editingGroup = group ? group.id : null;
      $('#addressbook_group_modal_title').text(group ? 'Gruppe bearbeiten' : 'Gruppe hinzufügen');
      $('#addressbook_group_name').val(group ? group.name : '');
      $('#addressbook_group_form_error').hide();
      const selected = new Set(group ? group.member_ids : []);
      const list = $('#addressbook_group_members').empty();
      if (!contacts.length) {
        list.append($('<p class="text-muted">').text('Noch keine Kontakte im Adressbuch.'));
      }
      contacts.forEach((contact) => {
        const checkbox = $('<input type="checkbox" class="addressbook-group-member">')
          .val(contact.id)
          .prop('checked', selected.has(contact.id));
        const label = $('<label>').append(checkbox).append(document.createTextNode(contact.callsign + ' – ' + contact.name));
        list.append($('<div class="checkbox">').append(label));
      });
      $('#addressbook_group_modal').one('shown.bs.modal', () => $('#addressbook_group_name').focus());
      $('#addressbook_group_modal').modal('show');
    }).catch((xhr) => {
      if (request === this.groupEditorRequest) {
        this.showError(xhr.responseText || 'Gruppe konnte nicht geöffnet werden.');
      }
    });
  }

  saveGroup() {
    const name = $('#addressbook_group_name').val().trim();
    if (!name) {
      $('#addressbook_group_form_error').text('Bitte einen Gruppennamen eintragen.').show();
      return;
    }
    const member_ids = $('#addressbook_group_members .addressbook-group-member:checked')
      .map((_, checkbox) => checkbox.value).get();
    const id = this.editingGroup;
    const url = id ? '/api/addressbook-groups/' + encodeURIComponent(id) : '/api/addressbook-groups';
    $('#addressbook_group_save').prop('disabled', true);
    $.ajax({
      url,
      method: id ? 'PUT' : 'POST',
      contentType: 'application/json',
      data: JSON.stringify({ name, member_ids }),
    }).done(() => {
      $('#addressbook_group_modal').modal('hide');
      this.loadGroups();
    }).fail((xhr) => {
      $('#addressbook_group_form_error').text(xhr.responseText || 'Speichern fehlgeschlagen.').show();
    }).always(() => $('#addressbook_group_save').prop('disabled', false));
  }

  removeGroup(id) {
    const group = this.groups.find((entry) => entry.id === id);
    if (!group || !window.confirm('Gruppe ' + group.name + ' wirklich löschen?')) return;
    $.ajax({
      url: '/api/addressbook-groups/' + encodeURIComponent(id),
      method: 'DELETE',
    }).done(() => this.loadGroups())
      .fail((xhr) => this.showError(xhr.responseText || 'Löschen fehlgeschlagen.'));
  }

  composeGroup(id) {
    // Fetch the latest resolved recipients to avoid addressing deleted or renamed contacts.
    $.getJSON('/api/addressbook-groups/' + encodeURIComponent(id))
      .done((group) => {
        if (this.activeSection !== 'groups' || !$('#addressbook').is(':visible')) return;
        if (!group.callsigns.length) {
          this.showError('Diese Gruppe enthält keine Empfänger.');
          return;
        }
        this.compose(group.callsigns);
      })
      .fail((xhr) => this.showError(xhr.responseText || 'Empfänger konnten nicht geladen werden.'));
  }

  compose(callsigns) {
    if (!callsigns.length) return;
    this.composer.close(true);
    $('#msg_to').tokenfield('setTokens', callsigns);
    $('#composer').modal('show');
    $('#msg_to-tokenfield').focus();
  }
}

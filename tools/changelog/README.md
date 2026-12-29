# Changelog

Tells Atlas what changed in Atlas itself, so the user can ask "What's new in Atlas?".

| Action | Access | What it does                                                                                     |
| ------ | ------ | ------------------------------------------------------------------------------------------------ |
| Read   | read   | The changes of the latest version, one version, or the newest few, and which version is running. |

## Writing the changelog

[CHANGELOG.md](CHANGELOG.md) is written by hand, for someone who uses Atlas and has never written code. Add each change they would care about as a list item under `## Next`, at the top of the file; create that heading if it is missing.

- Say what they can do now or what got better, in a friendly sentence or two. Lead with the benefit.
- Leave out how it works, technical terms, and anything they would not notice. If a change only matters to a developer, it does not belong here.
- Good: "Pick a color once, and Atlas looks the same on your phone and your computer." Too technical: "Appearance is stored in server settings instead of per browser."

The Release Atlas workflow turns `Next` into the version and date it releases. Atlas never reads out what is still under `Next`.

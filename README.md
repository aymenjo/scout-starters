# 🚀 scout – Points de départ des lives

Récupère le projet au début de chaque live et crée ta propre copie sur ton GitHub.

## ▶️ Session en cours : #v1.0.0 – Version 1 de scout

```bash
npx degit aymenjo/scout-starters#v1.0.0 mon-projet
```

Ensuite :

1. **Installe** : `cd mon-projet && npm install`
2. **Mets-le sur ton GitHub** :

```bash
git init && git add . && git commit -m "Départ session v1.0.0"
gh repo create mon-projet --private --source=. --push
```

> Première fois ? Installe [GitHub CLI](https://cli.github.com) puis connecte-toi avec `gh auth login`.

## 📚 Toutes les sessions

| Code | Thème |
|---|---|
| `session-1` | PRD & PLAN sont prêts |
| `phase-1` | Phase 1 : le tri automatique |
| `session-2` | Phases 1 et 2 réalisées |
| `v1.0.0` | Version 1 de scout |

Pour une autre session, remplace `v1.0.0` par son code dans la commande.

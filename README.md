# 🚀 scout – Points de départ des lives

Récupère le projet au début de chaque live et crée ta propre copie sur ton GitHub.

## ▶️ Session en cours : #1 – Phase 1 : le tri automatique

```bash
npx degit aymenjo/scout-starters#phase-1 mon-projet
```

Ensuite :

1. **Installe** : `cd mon-projet && npm install`
2. **Mets-le sur ton GitHub** :

```bash
git init && git add . && git commit -m "Départ session 1"
gh repo create mon-projet --private --source=. --push
```

> Première fois ? Installe [GitHub CLI](https://cli.github.com) puis connecte-toi avec `gh auth login`.

## 📚 Toutes les sessions

| Session | Thème |
|---|---|
| #1 | PRD & PLAN sont prêts |
| #2 | Phases 1 et 2 réalisées |
| #v1.0.0 | Version 1 de scout |
| #1 | Phase 1 : le tri automatique |

Pour une autre session, remplace `phase-1` par son code dans la commande.
